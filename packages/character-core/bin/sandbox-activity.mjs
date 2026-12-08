// Explicit synthetic sandbox only. No daemon, provider, arbitrary path reader or tool runner.
import { CharacterCore } from '../src/index.js';
const [directory,workspace,op,arg,extra]=process.argv.slice(2);
if(!directory || !workspace || !['list','schedule','grant','revoke','pause','resume','cancel','retry','run','diary','read-diary'].includes(op) || extra!==undefined){
  console.error('Usage: sandbox-activity.mjs <synthetic-directory> <workspace> <command> [event-id|UTC-day]');process.exitCode=2;
} else {
  const core=await CharacterCore.open(directory,{enableSandboxActivities:true});
  try {
    const a=core.sandboxActivities(workspace);
    const result=op==='list'?await a.list():op==='schedule'?await a.schedule(arg):op==='run'?await a.run(arg):
      op==='diary'?await a.writeDiary(arg):op==='read-diary'?await a.readDiary(arg):await a.control(arg,op);
    console.log(JSON.stringify(result??null));
  } catch(error){console.error(error.message);process.exitCode=1;} finally {await core.close();}
}
