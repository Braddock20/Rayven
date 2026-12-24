import { TelegramMusic } from "./telegram.js";
import { SerialQueue } from "./queue.js";
import { parseSessions } from "./session-config.js";

export class TelegramWorkerPool {
  constructor({env=process.env,timeoutMs,maxAudioBytes,maxPending=100}) {
    const sessions=parseSessions(env);
    if(!sessions.length) throw new Error("Set TELEGRAM_SESSION or TELEGRAM_SESSIONS.");
    this.workers=sessions.map((session,index)=>({
      id:index,
      telegram:new TelegramMusic({apiId:env.TELEGRAM_API_ID,apiHash:env.TELEGRAM_API_HASH,session,botUsername:env.TELEGRAM_BOT_USERNAME||"SaveZu_bot",timeoutMs,maxAudioBytes,workerId:index}),
      queue:new SerialQueue(maxPending)
    }));
    console.log(`[pool] Configured ${this.workers.length} Telegram worker(s). Each parallel worker must use a DIFFERENT Telegram account.`);
  }
  chooseWorker() {
    const connected = this.workers.filter(worker => worker.telegram.client?.connected);
    const candidates = connected.length ? connected : this.workers;
    return [...candidates].sort((a,b)=>a.queue.pending-b.queue.pending||a.id-b.id)[0];
  }
  retrieve(track,onStage=()=>{},onQueued=()=>{}) {
    const worker=this.chooseWorker();
    return worker.queue.run(async()=>{
      onStage("searching");
      return worker.telegram.retrieve(track,onStage);
    },onQueued);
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
  get stats(){return {workers:this.workers.map(w=>({worker:w.id+1,connected:Boolean(w.telegram.client?.connected),...w.queue.stats})),totalPending:this.workers.reduce((n,w)=>n+w.queue.pending,0),workerCount:this.workers.length,parallelRetrievals:this.workers.length};}
  async close(){await Promise.allSettled(this.workers.map(w=>w.telegram.close()));}
}
