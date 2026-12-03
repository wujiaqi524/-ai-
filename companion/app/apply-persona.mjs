import fs from "node:fs";
const persona = fs.readFileSync("E:\\NimuQDock-dsh\\companion\\app\\persona-xiaojingyu.txt", "utf8").trim();
const up = await fetch("http://127.0.0.1:3081/self/api/agents-update", { method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify({ id:"ag-s_mvnr94xy_7egx3y", name:"小鲸鱼", persona })});
console.log("persona:", up.status, persona.length);
