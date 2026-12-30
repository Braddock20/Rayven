import { TelegramMusic } from "./telegram.js";
import { SerialQueue } from "./queue.js";
import { parseSessions } from "./session-config.js";
import { parseBots } from "./provider-config.js";
import { buildQueryVariants } from "./query-plan.js";
import { rankProvidersByLoad } from "./provider-scheduler.js";

export class TelegramWorkerPool {
  constructor({env=process.env,timeoutMs,maxAudioBytes,maxPending=100}) {
    const sessions=parseSessions(env);
    if(!sessions.length) throw new Error("Set TELEGRAM_SESSION or TELEGRAM_SESSIONS.");
    this.bots=parseBots(env);
    this.providerReservations = new Map();
    this.providerWaiters = [];
    this.waitingRetrievals = 0;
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
    const result=queue.run(()=>task(worker),onQueued);
    result.then(()=>this.notifyProviderAvailable(),()=>this.notifyProviderAvailable());
    return result;
  }
  providerLoad(bot) {
    const queued = this.workers.reduce((total, worker) => total + (worker.queues.get(bot)?.stats.pending || 0), 0);
    return queued + (this.providerReservations.get(bot) || 0);
  }
  notifyProviderAvailable() {
    const waiters=this.providerWaiters.splice(0);
    for (const wake of waiters) wake();
  }
  async acquireIdleProvider(excluded,onQueued=()=>{}) {
    while (true) {
      const bot=this.orderedProviders(excluded).find(candidate=>this.providerLoad(candidate)===0);
      if (bot) {
        this.providerReservations.set(bot,(this.providerReservations.get(bot)||0)+1);
        return bot;
      }
      this.waitingRetrievals++;
      onQueued({position:this.waitingRetrievals,waitingFor:"any_idle_provider"});
      await new Promise(resolve=>this.providerWaiters.push(resolve));
      this.waitingRetrievals=Math.max(0,this.waitingRetrievals-1);
    }
  }
  runReservedProvider(bot,task,onQueued=()=>{}) {
    const reserved=this.providerReservations.get(bot)||0;
    if(reserved>0) this.providerReservations.set(bot,reserved-1);
    return this.runProvider(bot,task,onQueued);
  }
  orderedProviders(excluded = new Set()) {
    const pending = Object.fromEntries(this.bots.map(bot => [bot, this.providerLoad(bot)]));
    return rankProvidersByLoad(this.bots, pending, excluded);
  }
  async retrieve(track,onStage=()=>{},onQueued=()=>{},onAttempt=()=>{}) {
    const attempted = new Set();
    const failures = [];
    const variants = buildQueryVariants(track);
    while (attempted.size < this.bots.length) {
      const bot = await this.acquireIdleProvider(attempted,onQueued);
      const attemptIndex = attempted.size;
      attempted.add(bot);
      const variant = variants[Math.min(attemptIndex, Math.max(0, variants.length - 1))];
      const providerTrack = variant ? { ...track, searchQuery: variant.query } : track;
      const worker = this.chooseWorker(bot);
      onAttempt({ bot, status: "queued", workerId: worker.id, queryVariant: variant?.reason || "canonical" });
      try {
        console.log(`[pool] Assigning unique recording task to @${bot} on worker ${worker.id + 1}; provider load=${this.providerLoad(bot)}; query variant=${variant?.reason || "canonical"}.`);
        const result = await this.runReservedProvider(bot, async selectedWorker => {
          onAttempt({ bot, status: "searching", workerId: selectedWorker.id, queryVariant: variant?.reason || "canonical" });
          onStage(`searching_${bot}`);
          return selectedWorker.telegram.retrieve(providerTrack, stage => onStage(`${stage}_${bot}`), bot);
        }, info => onQueued({ provider: bot, ...info }));
        console.log(`[pool] @${bot} completed the unique recording task. No duplicate provider retrievals were started.`);
        onAttempt({ bot, status: "won", workerId: result.workerId });
        return { ...result, provider: bot, providerAttempts: [...attempted] };
      } catch (error) {
        failures.push({ bot, message: error?.message || String(error) });
        onAttempt({ bot, status: "failed", error: error?.message || String(error) });
        console.warn(`[pool] @${bot} failed; handing the same recording identity to the next available provider: ${error?.message || error}`);
      }
    }
    throw new Error(`All providers failed for this recording: ${failures.map(f => `@${f.bot}: ${f.message}`).join(" | ")}`);
  }
  async searchFallback(query,{timeoutMs=18000}={}) {
    // DeezerMusicBot mirrors Deezer catalog — skip for search (Pulse already searched Deezer).
    const searchBots = this.bots.filter(bot => String(bot).replace(/^@/, "").toLowerCase() !== "deezermusicbot");
    const attempts=searchBots.map((bot,index)=>this.runProvider(bot,worker=>{
      console.log(`[pool] Search fan-out ${index+1}/${searchBots.length}: @${bot}.`);
      return worker.telegram.searchResults(query,bot,timeoutMs);
    }));
    const settled=await Promise.allSettled(attempts);
    const results=[];
    settled.forEach((item,index)=>{
      if(item.status==="fulfilled") results.push(...item.value);
      else console.warn(`[pool] Search provider @${searchBots[index]} failed: ${item.reason?.message||item.reason}`);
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
    return {bots:this.bots,providers,workers,workerCount:this.workers.length,providerCount:this.bots.length,active:workers.reduce((n,w)=>n+w.active,0),waiting:workers.reduce((n,w)=>n+w.waiting,0)+this.waitingRetrievals,waitingRetrievals:this.waitingRetrievals,pending:workers.reduce((n,w)=>n+w.pending,0)+this.waitingRetrievals};
  }
  async close(){await Promise.allSettled(this.workers.map(w=>w.telegram.close()));}
}
