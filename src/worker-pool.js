import { TelegramMusic } from "./telegram.js";
import { SerialQueue } from "./queue.js";
import { parseSessions } from "./session-config.js";
import { parseBots } from "./provider-config.js";

export class TelegramWorkerPool {
  constructor({env=process.env,timeoutMs,maxAudioBytes,maxPending=100}) {
    const sessions=parseSessions(env);
    if(!sessions.length) throw new Error("Set TELEGRAM_SESSION or TELEGRAM_SESSIONS.");
    this.bots=parseBots(env);
    this.workers=sessions.map((session,index)=>({
      id:index,
      telegram:new TelegramMusic({apiId:env.TELEGRAM_API_ID,apiHash:env.TELEGRAM_API_HASH,session,botUsername:this.bots[0],timeoutMs,maxAudioBytes,workerId:index}),
      queues:new Map(this.bots.map(bot=>[bot,new SerialQueue(maxPending)]))
    }));
    console.log(`[pool] Providers in priority order: ${this.bots.map(b=>`@${b}`).join(" -> ")}`);
    console.log(`[pool] ${this.workers.length} Telegram account worker(s); each account has one isolated queue per bot conversation.`);
  }
  chooseWorker(bot) {
    const candidates=this.workers;
    return [...candidates].sort((a,b)=>a.queues.get(bot).pending-b.queues.get(bot).pending||a.id-b.id)[0];
  }
  async retrieve(track,onStage=()=>{},onQueued=()=>{}) {
    const failures=[];
    for (const bot of this.bots) {
      const worker=this.chooseWorker(bot), queue=worker.queues.get(bot);
      try {
        onStage("searching");
        console.log(`[pool] Trying provider @${bot} on worker ${worker.id+1}.`);
        const result=await queue.run(()=>worker.telegram.retrieve(track,onStage,bot),onQueued);
        return {...result,provider:bot};
      } catch(error) {
        failures.push({bot,error:error?.message||String(error)});
        console.warn(`[pool] Provider @${bot} failed; falling back.`,error?.message||error);
      }
    }
    throw new Error(`All retrieval bots failed: ${failures.map(f=>`@${f.bot}: ${f.error}`).join(" | ")}`);
  }
  copyToSavedMessages(workerId,buffer,filename,caption) {
    const worker=this.workers[Number(workerId)];
    if(!worker) return Promise.reject(new Error("Telegram worker for this job is unavailable."));
    return worker.telegram.copyToSavedMessages(buffer,filename,caption);
  }
  async connectAll() {
    const results=await Promise.allSettled(this.workers.map(w=>w.telegram.connect()));
    results.forEach((r,i)=>{if(r.status==="rejected")console.error(`[pool] Worker ${i+1} failed to connect:`,r.reason?.message||r.reason);});
    if(results.every(r=>r.status==="rejected")) throw new Error("No Telegram workers connected successfully.");
    return results;
  }
  get stats(){
    const workers=this.workers.map(w=>{
      const queues=[...w.queues.values()], active=queues.reduce((n,q)=>n+(q.stats.active||0),0), waiting=queues.reduce((n,q)=>n+(q.stats.waiting||0),0);
      return {worker:w.id+1,connected:Boolean(w.telegram.client?.connected),active,waiting,pending:active+waiting,providers:Object.fromEntries([...w.queues].map(([bot,q])=>[bot,q.stats]))};
    });
    return {bots:this.bots,workers,workerCount:this.workers.length,providerCount:this.bots.length,active:workers.reduce((n,w)=>n+w.active,0),waiting:workers.reduce((n,w)=>n+w.waiting,0),pending:workers.reduce((n,w)=>n+w.pending,0)};
  }
  async close(){await Promise.allSettled(this.workers.map(w=>w.telegram.close()));}
}
