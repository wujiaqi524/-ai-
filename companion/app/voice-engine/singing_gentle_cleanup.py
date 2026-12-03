"""One mild high-frequency attenuation comparison, preserving the original 6H performance."""
import json
import time
import uuid
from pathlib import Path

from model_files import atomic_json
from soulx_audition import ENGINE,ROOT,digest
from singing_trial_records import register_trial


def gentle_cleanup(samples,rate,max_reduction_db=2.5):
    import numpy as np
    from scipy.signal import stft,istft
    if samples.ndim!=1 or not len(samples) or not np.isfinite(samples).all() or rate!=24000:
        raise ValueError('Expected finite 24kHz mono audio')
    if not np.isfinite(max_reduction_db) or not 0<=max_reduction_db<=3:
        raise ValueError('Cleanup attenuation must be within 0-3 dB')
    frequencies,_,spectrum=stft(samples,fs=rate,nperseg=1024,noverlap=768,boundary='zeros',padded=True)
    blend=np.clip((frequencies-3500)/4500,0,1)
    blend=blend*blend*(3-2*blend)
    gain=10**(-max_reduction_db*blend/20)
    filtered=spectrum*gain[:,None]
    _,output=istft(filtered,fs=rate,nperseg=1024,noverlap=768,boundary=True)
    output=output[:len(samples)]
    source_rms=float(np.sqrt(np.mean(samples.astype('float64')**2)))
    output_rms=float(np.sqrt(np.mean(output**2)))
    if source_rms<1e-6 or output_rms<1e-6:
        raise ValueError('Silent source')
    loudness_gain=min(source_rms/output_rms,.95/max(float(np.max(np.abs(output))),1e-9))
    output=(output*loudness_gain).astype('float32')
    return output,{'method':'fixed smooth zero-phase spectral high shelf',
        'onsetHz':3500,'fullAttenuationHz':8000,'maxHighBandReductionDb':max_reduction_db,
        'stftWindow':1024,'stftHop':256,'loudnessMatchGain':loudness_gain,
        'sourceRms':source_rms,'outputRms':output_rms*loudness_gain,
        'adaptiveGateUsed':False,'pitchOrTimeProcessingUsed':False,
        'limitations':'May soften air or consonants; cannot repair vocoder distortion or clipped audio; improvement requires listening'}


def main():
    import numpy as np
    import soundfile as sf
    status_file=ENGINE/'singing/diagnostics/status.json'
    status=json.loads(status_file.read_text(encoding='utf-8'))
    comparison=status['scoreQualityComparison']
    feedback='还是不干净'
    comparison.update(auditoryReview='no-perceptible-cleanliness-improvement',userFeedback=feedback,routePaused=True)
    comparison['result'].update(singingReview='needs-improvement',auditoryReview='needs-improvement',userFeedback=feedback)
    record=Path(comparison['result']['audio']).parent/'result.json'
    data=json.loads(record.read_text(encoding='utf-8'))
    atomic_json(record,{**data,'singingReview':'needs-improvement','auditoryReview':'needs-improvement','userFeedback':feedback})
    atomic_json(status_file,status)
    baseline=status['scoreMelodyComparison']['result']
    if digest(baseline['audio'])!=baseline['audioSha256']:
        raise ValueError('6H source changed')
    samples,rate=sf.read(baseline['audio'],dtype='float32')
    cleaned,parameters=gentle_cleanup(samples,rate)
    output=ROOT/'output'/('cleanup-6H-'+time.strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:6])
    output.mkdir(parents=True)
    file=output/'6H3-gentle-high-frequency-cleanup.wav'
    sf.write(file,cleaned,rate,subtype='PCM_16')
    result={'complete':True,'audio':str(file),'audioSha256':digest(file),'source':baseline['audio'],
        'sourceSha256':baseline['audioSha256'],'savedVoice':baseline['savedVoice'],'lyrics':baseline['lyrics'],
        'durationSeconds':len(cleaned)/rate,'sampleRate':rate,'channels':1,'operation':'mild-high-frequency-filter-only',
        'peak':float(np.max(np.abs(cleaned))),'parameters':parameters,
        'singingReview':'pending','auditoryReview':'pending','qqConnected':False}
    atomic_json(output/'result.json',result)
    # Read again so no unrelated updated feedback is replaced by an earlier snapshot.
    status=json.loads(status_file.read_text(encoding='utf-8'))
    register_trial(status,'scoreCleanupComparison',result)
    atomic_json(status_file,status)
    prefs_file=ENGINE/'singing/audition-preferences.json'
    prefs=json.loads(prefs_file.read_text(encoding='utf-8'))
    prefs.update(latestFeedback='6H2仍不干净；保留6H唱法，停止增加合成步数',qualityStepsRoutePaused=True,
        nextDirection='核对瑕疵类型，6H3仅轻压高频作对照；若损伤字头/气息或无改善就撤回')
    atomic_json(prefs_file,prefs)
    print(json.dumps({'complete':True,'variant':'6H3','audio':str(file),'seconds':result['durationSeconds'],'maxReductionDb':2.5}))


if __name__=='__main__':
    main()
