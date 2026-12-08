import { Brain } from './brain.mjs';
import { chatModel } from './model.mjs';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { randomUUID } from 'node:crypto';
const path=process.env.AI_BRAIN_DB || join(homedir(),'.ai-brain-sandbox','brain.sqlite');
mkdirSync(dirname(path),{recursive:true,mode:0o700});
const b=new Brain(path);const out=x=>console.log(JSON.stringify(x,null,2));
if(process.argv.includes('--worker')){
  const cycle=()=>{try{b.plan();const receipt=b.tick();if(receipt)out(receipt);const zone=process.env.AI_BRAIN_TIMEZONE||'UTC';const day=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());b.journal(day,zone,'global')}catch(e){console.error(e.message);process.exitCode=1}};
  cycle();if(process.argv.includes('--once'))b.close();else{const timer=setInterval(cycle,5000);process.on('SIGINT',()=>{clearInterval(timer);b.close();process.exit(0)});process.on('SIGTERM',()=>{clearInterval(timer);b.close();process.exit(0)})}
}else{
  const rl=createInterface({input:process.stdin,output:process.stdout});let session=randomUUID(),scope='global';
  console.log('AI Brain sandbox — 默认离线演示。/help 查看命令。');out(b.identity());
  for await(const line of rl){
    const [cmd,...parts]=line.trim().split(/\s+/);const value=parts.join(' ');
    try{
      if(cmd==='/quit')break;
      if(cmd==='/help')console.log('/new | /scope global 或 workspace:NAME | /chat normal 文本 | /chat private 文本 | /model normal 文本（需显式配置已审查的本地服务） | /state | /recall 词 | /events | /correct ID 文本 | /withdraw ID | /journal YYYY-MM-DD 时区 | /history YYYY-MM-DD 时区 | /allow N | /pause | /plan | /tick | /jobs | /cancel ID | /permissions | /quit');
      else if(cmd==='/new'){session=randomUUID();out({session,identity:b.identity()})}
      else if(cmd==='/scope'){b.visible(value);scope=value;out({scope})}
      else if(cmd==='/chat'||cmd==='/model'){const [sensitivity,...words]=parts;const input={session,scope,sensitivity,text:words.join(' ')};out(cmd==='/chat'?b.chat(input):await chatModel(b,input,{endpoint:process.env.AI_BRAIN_MODEL_ENDPOINT,model:process.env.AI_BRAIN_MODEL_NAME}))}
      else if(cmd==='/state')out(b.state(scope));
      else if(cmd==='/recall')out(b.recall(scope,value));
      else if(cmd==='/events')out(b.visible(scope));
      else if(cmd==='/correct')out(b.correct(parts[0],scope,parts.slice(1).join(' ')));
      else if(cmd==='/withdraw')out(b.withdraw(value,scope));
      else if(cmd==='/journal')out(b.journal(parts[0],parts[1],scope));
      else if(cmd==='/history')out(b.journalHistory(parts[0],parts[1],scope));
      else if(cmd==='/allow')out(b.permission(true,Number(value)));
      else if(cmd==='/pause')out(b.permission(false,b.permissions().remaining));
      else if(cmd==='/plan')out(b.plan());
      else if(cmd==='/tick')out(b.tick());
      else if(cmd==='/jobs')out(b.jobs());
      else if(cmd==='/cancel')out(b.cancel(value));
      else if(cmd==='/permissions')out(b.permissions());
      else console.log('未识别命令；请明确选择消息敏感度。');
    }catch(e){console.error(e.message)}
  }
  rl.close();b.close();
}
