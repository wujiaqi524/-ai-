"""Isolate the existing ACE VAE with lossless local HTTP encode/decode jobs."""
import json
from pathlib import Path
import socket
import subprocess
import time
from datetime import datetime
from uuid import uuid4

from model_files import atomic_json
from soulx_audition import ENGINE, digest


def wait_result(client, base, job, process, deadline):
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError('ACE server exited; inspect server.log')
        response=client.get(base+'/job',params={'id':job},timeout=10)
        response.raise_for_status()
        status=response.json()['status']
        if status=='done':
            result=client.get(base+'/job',params={'id':job,'result':1},timeout=30)
            result.raise_for_status()
            return result
        if status in ('failed','cancelled'):
            raise RuntimeError(f'VAE job {job}: {response.text}')
        time.sleep(.25)
    raise TimeoutError('VAE diagnostic deadline exceeded')


def main():
    import requests
    import soundfile as sf
    import numpy as np
    import librosa
    ace=ENGINE/'singing/ace'
    previous=json.loads((ace/'style-edit/latest.json').read_text(encoding='utf-8'))
    receipt=json.loads((ace/'runtime/receipt.json').read_text(encoding='utf-8'))
    for item in receipt['files']:
        file=ace/'runtime'/item['name']
        if digest(file)!=item['localSha256']:
            raise ValueError('Runtime no longer matches local receipt: '+item['name'])
    vae=next(x for x in previous['modelFiles']if x['file']=='vae-BF16.gguf')
    if digest(ace/'models'/vae['file'])!=vae['sha256']:
        raise ValueError('VAE weight verification failed')
    state=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    delivery=state['scoreLocalArticulationComparison']['result']['localDelivery']
    if delivery.get('articulationReview')!='accepted-by-user':
        raise ValueError('Expected approved local 9A repair')
    sources=[('7E',state['scoreChatReferenceComparison']['result']),('9A',delivery)]
    folder=ace/'audit/vae-roundtrip'/(datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+uuid4().hex[:6])
    folder.mkdir(parents=True)
    status={'complete':False,'stage':'starting','AProfileSha256':digest(ENGINE.parent/'voice-profile.json'),
            'vaeSha256':vae['sha256'],'runtimeReceiptSha256':digest(ace/'runtime/receipt.json'),
            'runtimeDigestAuthority':'local receipt, not publisher attestation','styleGenerationUsed':False,
            'separationUsed':False,'accompanimentAdded':False,'auditoryReview':'pending'}
    if status['AProfileSha256']!=previous['AProfileSha256']:
        raise ValueError('A profile changed')
    atomic_json(folder/'status.json',status)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    base=f'http://127.0.0.1:{port}'
    client=requests.Session();client.trust_env=False
    process=None;reports=[];deadline=time.monotonic()+600
    try:
        with (folder/'server.log').open('wb') as log:
            process=subprocess.Popen([str(ace/'runtime/ace-server.exe'),'--models',str(ace/'models'),
                '--host','127.0.0.1','--port',str(port)],stdout=log,stderr=subprocess.STDOUT,
                creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            ready=False
            for _ in range(160):
                if process.poll() is not None:raise RuntimeError('ACE server failed to start')
                try:
                    response=client.get(base+'/health',timeout=1)
                    if response.ok:ready=True;break
                except requests.RequestException:pass
                time.sleep(.25)
            if not ready:raise TimeoutError('ACE health check failed')
            (folder/'props.json').write_text(client.get(base+'/props',timeout=10).text,encoding='utf-8')
            for label,source in sources:
                if digest(source['audio'])!=source['audioSha256']:raise ValueError(label+' source changed')
                samples,rate=sf.read(source['audio'],dtype='float32')
                if rate!=24000 or samples.ndim!=1:raise ValueError('Expected mono 24k source')
                # Both branches share the same 24k -> 48k stereo -> 24k resampling path.
                prepared=librosa.resample(samples,orig_sr=24000,target_sr=48000)
                input_file=folder/(label+'-codec-input.wav')
                sf.write(input_file,np.stack([prepared,prepared],axis=1),48000,subtype='FLOAT')
                control=librosa.resample(prepared,orig_sr=48000,target_sr=24000)[:len(samples)]
                response=client.post(base+'/vae',files={'audio':(input_file.name,input_file.read_bytes(),'audio/wav')},timeout=20)
                response.raise_for_status()
                encoded=wait_result(client,base,response.json()['id'],process,deadline)
                latent=encoded.content
                if not latent or len(latent)%256 or not np.isfinite(np.frombuffer(latent,dtype='<f4')).all():
                    raise ValueError('Invalid VAE latent result')
                latent_file=folder/(label+'.vae');latent_file.write_bytes(latent)
                response=client.post(base+'/vae',files={'src_latents':(label+'.vae',latent,'application/octet-stream'),
                    'request':('request.json',json.dumps({'output_format':'wav32'}),'application/json')},timeout=20)
                response.raise_for_status()
                decoded=wait_result(client,base,response.json()['id'],process,deadline)
                raw=folder/(label+'-decoded.bin');raw.write_bytes(decoded.content)
                if decoded.content[:4]!=b'RIFF' or decoded.content[8:12]!=b'WAVE':
                    raise ValueError('Decode was not lossless WAV; cannot claim isolated VAE comparison: '+decoded.headers.get('Content-Type',''))
                raw_wav=raw.with_suffix('.wav');raw.rename(raw_wav)
                subtype=sf.info(raw_wav).subtype
                if subtype not in ('PCM_16','PCM_24','PCM_32','FLOAT','DOUBLE'):
                    raise ValueError('Compressed WAV is not an isolated VAE comparison')
                audio,sr=sf.read(raw_wav,dtype='float32',always_2d=True)
                if not np.isfinite(audio).all() or abs(len(audio)/sr-len(samples)/24000)>.1:
                    raise ValueError('Invalid decoded waveform')
                reconstructed=librosa.resample(audio.mean(axis=1),orig_sr=sr,target_sr=24000)
                if len(reconstructed)<len(samples):raise ValueError('Decoded waveform shorter than source')
                tail=len(reconstructed)-len(samples);reconstructed=reconstructed[:len(samples)]
                gain=min(1.,.95/max(float(np.max(np.abs(control))),float(np.max(np.abs(reconstructed)))))
                control_file=folder/(label+'-control.wav');output_file=folder/(label+'-roundtrip.wav')
                sf.write(control_file,control*gain,24000,subtype='PCM_16');sf.write(output_file,reconstructed*gain,24000,subtype='PCM_16')
                reports.append({'label':label,'source':source['audio'],'sourceSha256':source['audioSha256'],
                    'preparedInputSha256':digest(input_file),'latentSha256':digest(latent_file),'latentFrames':len(latent)//256,
                    'control':str(control_file),'controlSha256':digest(control_file),'audio':str(output_file),'audioSha256':digest(output_file),
                    'seconds':len(samples)/24000,'rawDecodeSampleRate':sr,'rawDecodeChannels':audio.shape[1],
                    'rawDecodeSubtype':subtype,
                    'tailTrimmedSeconds':tail/24000,'sharedPairGain':gain,
                    'waveformCorrelation':float(np.corrcoef(control,reconstructed)[0,1]),
                    'rmsChangeDb':float(20*np.log10(np.sqrt(np.mean(reconstructed**2))/max(np.sqrt(np.mean(control**2)),1e-9))),
                    'sourceUnchanged':digest(source['audio'])==source['audioSha256'],'auditoryReview':'pending'})
                status.update(stage='decoded-'+label,reports=reports);atomic_json(folder/'status.json',status)
    except BaseException as error:
        status.update(stage='failed',error=str(error));raise
    finally:
        if process is not None and process.poll() is None:
            process.terminate()
            try:process.wait(timeout=10)
            except subprocess.TimeoutExpired:process.kill();process.wait(timeout=10)
        status['serverStopped']=process is None or process.poll() is not None
        status['AProfileUnchanged']=digest(ENGINE.parent/'voice-profile.json')==status['AProfileSha256']
        atomic_json(folder/'status.json',status)
        client.close()
    status.update(complete=True,stage='awaiting-diagnostic-listening',reports=reports)
    atomic_json(folder/'status.json',status)
    atomic_json(ace/'audit/vae-roundtrip/latest.json',{**status,'folder':str(folder)})
    print(json.dumps({'complete':True,'folder':str(folder),'reports':reports},ensure_ascii=True))


if __name__=='__main__':main()
