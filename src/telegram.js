import { TelegramClient, Api } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { bestButton } from "./matching.js";
const sleep = ms => new Promise(r => setTimeout(r, ms));

export class TelegramMusic {
  constructor({apiId,apiHash,session,botUsername,timeoutMs,maxAudioBytes}) {
    this.apiId=Number(apiId); this.apiHash=apiHash; this.sessionString=session;
    this.botUsername=String(botUsername || "SaveZu_bot").replace(/^@/, "");
    this.timeoutMs=timeoutMs; this.maxAudioBytes=maxAudioBytes; this.client=null; this.connecting=null;
  }
  async connect() {
    if (this.client?.connected) return;
    if (this.connecting) return this.connecting;
    this.connecting=(async()=>{
      if(!this.apiId||!this.apiHash||!this.sessionString) throw new Error("Telegram credentials are not configured.");
      const client=new TelegramClient(new StringSession(this.sessionString),this.apiId,this.apiHash,{connectionRetries:5,requestRetries:2,autoReconnect:true});
      await client.connect();
      if(!(await client.checkAuthorization())) { await client.disconnect(); throw new Error("Telegram session is not authorized. Run npm run login again."); }
      this.client=client;
    })();
    try { await this.connecting; } finally { this.connecting=null; }
  }
  async retrieve(track,onStage=()=>{}) {
    await this.connect();
    const title=String(track.title||"").trim(), artist=String(track.artist||"").trim();
    if(!title||!artist) throw new Error("Both song title and artist are required.");
    // The bot's search receives ONLY these two fields. Never append album/ISRC/URLs.
    const query=`${title} ${artist}`.replace(/\s+/g," ").trim();
    const bot=this.botUsername, start=Date.now();
    const before=await this.client.getMessages(bot,{limit:1});
    const firstId=before[0]?.id||0;
    onStage("searching"); await this.client.sendMessage(bot,{message:query});
    let clicked=false, selectedLabel=""; const fingerprints=new Map();
    while(Date.now()-start<this.timeoutMs) {
      const messages=await this.client.getMessages(bot,{limit:25});
      for(const msg of [...messages].reverse()) {
        if(!msg||msg.id<=firstId) continue;
        const fp=`${msg.message||""}|${msg.replyMarkup?.rows?.length||0}|${msg.media?.className||""}`;
        if(fingerprints.get(msg.id)===fp&&!msg.media?.document) continue;
        fingerprints.set(msg.id,fp);
        if(msg.media?.document&&this.isAudio(msg)) {
          onStage("receiving");
          const bytes=await this.client.downloadMedia(msg,{workers:1});
          const buffer=Buffer.from(bytes||[]);
          if(!buffer.length) continue;
          if(buffer.length>this.maxAudioBytes) throw new Error(`Audio exceeds ${Math.round(this.maxAudioBytes/1048576)} MB limit.`);
          const filename=this.filename(title,artist);
          // Save a copy to the logged-in account's Saved Messages (Telegram chat "me").
          onStage("copying"); buffer.name=filename;
          await this.client.sendFile("me",{file:buffer,caption:`${title} — ${artist}\nAuren Music API`,forceDocument:true,workers:1});
          onStage("complete");
          return {buffer,filename,mimeType:msg.media.document.mimeType||"audio/mpeg",selectedLabel};
        }
        if(!clicked&&msg.replyMarkup?.rows?.length) {
          const match=bestButton({title,artist},msg.replyMarkup.rows);
          if(match) {
            onStage("selecting");
            await this.client.invoke(new Api.messages.GetBotCallbackAnswer({peer:bot,msgId:msg.id,data:match.button.data}));
            clicked=true; selectedLabel=match.label;
          }
        }
      }
      await sleep(1000);
    }
    if(!clicked) throw new Error("No Telegram result confidently matched BOTH song title and artist. No result was selected.");
    throw new Error("The matching result was selected, but Telegram did not deliver audio before timeout.");
  }
  isAudio(msg) {
    const doc=msg.media?.document; if(!doc) return false;
    return String(doc.mimeType||"").toLowerCase().startsWith("audio/") || (doc.attributes||[]).some(a=>a.className==="DocumentAttributeAudio");
  }
  filename(title,artist) { return `${title} - ${artist}`.replace(/[<>:"/\\|?*\x00-\x1F]/g,"").replace(/\s+/g," ").trim().slice(0,140)+".mp3"; }
  async close() { if(this.client) { await this.client.disconnect(); this.client=null; } }
}
