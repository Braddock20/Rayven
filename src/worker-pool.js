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
    console.log(`[pool] Cooperative providers in priority order: ${this.bots.map(b=>`@${b}`).join(" -> ")}`);
    console.log(`[pool] ${this.workers.length} Telegram account worker(s); every provider has an independent conversation lane.`);
  }
  chooseWorker(bot) {
    return [...this.workers].sort((a,b)=>a.queues.get(bot).pending-b.queues.get(bot).pending||a.id-b.id)[0];
  }
  runProvider(bot,task,onQueued=()=>{}) {
    const worker=this.chooseWorker(bot), queue=worker.queues.get(bot);
    return queue.run(()=>task(worker),onQueued);
  }
  async retrieve(track,onStage=()=>{},onQueued=()=>{}) {
    const attempts=this.bots.map((bot,index)=>this.runProvider(bot,async worker=>{
      if(index) await new Promise(resolve=>setTimeout(resolve,index*120));
      console.log(`[pool] Cooperative search ${index+1}/${this.bots.length}: @${bot} on worker ${worker.id+1}.`);
      onStage(`searching_${bot}`);
      const result=await worker.telegram.retrieve(track,stage=>onStage(`${stage}_${bot}`),bot);
      return {...result,provider:bot};
    },info=>onQueued({provider:bot,...info})));
    // Every provider starts work for the same job. The first validated audio wins;
    // remaining providers continue safely to finish their own chat transaction.
    try {
      const winner=await Promise.any(attempts);
      console.log(`[pool] Job won by @${winner.provider} (worker ${winner.workerId+1}); other provider attempts are draining independently.`);
      return winner;
    } catch(error) {
      const reasons=(error.errors||[]).map((e,i)=>`@${this.bots[i]}: ${e?.message||e}`).join(" | ");
      throw new Error(`All cooperative providers failed: ${reasons}`);
    }
  }
  async searchFallback(query,{timeoutMs=18000}={}) {
    const attempts=this.bots.map((bot,index)=>this.runProvider(bot,worker=>{
      console.log(`[pool] Search fan-out ${index+1}/${this.bots.length}: @${bot}.`);
      return worker.telegram.searchResults(query,bot,timeoutMs);
    }));
    const settled=await Promise.allSettled(attempts);
    const results=[];
    settled.forEach((item,index)=>{
      if(item.status==="fulfilled") results.push(...item.value);
      else console.warn(`[pool] Search provider @${this.bots[index]} failed: ${item.reason?.message||item.reason}`);
    });
    const seen=new Set();
    return results.filter(item=>{const key=`${item.title}|${item.artist}`.toLowerCase();if(seen.has(key))return false;seen.add(key);return true;});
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
    const providers=this.bots.map(bot=>({bot,active:workers.reduce((n,w)=>n+(w.providers[bot]?.active||0),0),waiting:workers.reduce((n,w)=>n+(w.providers[bot]?.waiting||0),0),pending:workers.reduce((n,w)=>n+(w.providers[bot]?.pending||0),0)}));
    return {bots:this.bots,providers,workers,workerCount:this.workers.length,providerCount:this.bots.length,active:workers.reduce((n,w)=>n+w.active,0),waiting:workers.reduce((n,w)=>n+w.waiting,0),pending:workers.reduce((n,w)=>n+w.pending,0)};
  }
  async close(){await Promise.allSettled(this.workers.map(w=>w.telegram.close()));}
}
