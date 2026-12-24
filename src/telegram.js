import { TelegramClient, Api } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { bestButton, flattenButtons } from "./matching.js";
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
    // Deliberately search using ONLY the exact Deezer title and artist.
    const query=`${title} ${artist}`.replace(/\s+/g," ").trim();
    const bot=this.botUsername, started=Date.now();
    const peer=await this.client.getInputEntity(bot);
    const before=await this.client.getMessages(peer,{limit:1});
    const firstId=before[0]?.id||0;
    console.log(`[telegram] Sending search to @${bot}: ${query}; latest message before request=${firstId}`);
    onStage("searching");
    await this.client.sendMessage(peer,{message:query});

    let clicked=false, selectedLabel="", lastProgressLog=0;
    const seen=new Map();
    while(Date.now()-started<this.timeoutMs) {
      const messages=await this.client.getMessages(peer,{limit:30});
      for(const msg of [...messages].reverse()) {
        if(!msg || msg.id<=firstId) continue;
        const rows=msg.replyMarkup?.rows||[];
        const buttons=flattenButtons(rows);
        const mediaClass=msg.media?.className||"none";
        const fp=`${msg.message||""}|${buttons.map(b=>b.text).join("~")}|${mediaClass}|${msg.editDate||""}`;
        if(seen.get(msg.id)===fp && !(msg.media?.document && this.isAudio(msg))) continue;
        seen.set(msg.id,fp);

        if(msg.message) console.log(`[telegram] Bot message ${msg.id}: ${String(msg.message).slice(0,220).replace(/\s+/g," ")}`);
        if(buttons.length) console.log(`[telegram] Message ${msg.id} has buttons: ${buttons.map(b=>String(b.text||"")).join(" | ")}`);

        if(msg.media?.document && this.isAudio(msg)) {
          console.log(`[telegram] Audio document detected in message ${msg.id}`);
          onStage("receiving");
          const bytes=await this.client.downloadMedia(msg,{workers:1});
          const buffer=Buffer.from(bytes||[]);
          if(!buffer.length) { console.log("[telegram] Document download returned zero bytes; continuing to poll."); continue; }
          if(buffer.length>this.maxAudioBytes) throw new Error(`Audio exceeds ${Math.round(this.maxAudioBytes/1048576)} MB limit.`);
          const filename=this.filename(title,artist);
          onStage("audio_ready");
          return {buffer,filename,mimeType:msg.media.document.mimeType||"audio/mpeg",selectedLabel};
        }

        if(!clicked && buttons.length) {
          const match=bestButton({title,artist},rows);
          if(match) {
            onStage("selecting");
            console.log(`[telegram] Selecting exact title+artist match: ${match.label}`);
            try {
              const answer=await this.client.invoke(new Api.messages.GetBotCallbackAnswer({peer,msgId:msg.id,data:match.button.data}));
              console.log(`[telegram] Callback accepted; alert=${Boolean(answer?.alert)} message=${String(answer?.message||"").slice(0,160)}`);
            } catch(error) {
              console.error(`[telegram] Callback click failed for message ${msg.id}:`,error?.message||error);
              throw new Error(`Found matching result "${match.label}" but Telegram rejected the button click: ${error?.message||"unknown callback error"}`);
            }
            clicked=true; selectedLabel=match.label;
            onStage("waiting_for_audio");
          } else {
            console.log(`[telegram] No confident title+artist match in buttons on message ${msg.id}.`);
          }
        }
      }
      if(Date.now()-lastProgressLog>10000) {
        lastProgressLog=Date.now();
        console.log(`[telegram] Still waiting; clicked=${clicked}; elapsed=${Math.round((Date.now()-started)/1000)}s`);
      }
      // Short polling interval keeps the hand-off close to the bot update without
      // hammering Telegram with an excessively tight request loop.
      await sleep(clicked ? 250 : 350);
    }
    if(!clicked) throw new Error("Telegram search was sent, but no inline result button matching BOTH the song title and artist was detected. Check Render logs for the bot message and button labels.");
    throw new Error(`Telegram accepted the result button "${selectedLabel}", but no audio document arrived before timeout.`);
  }
  async copyToSavedMessages(buffer, filename, caption = "Auren Music API") {
    await this.connect();
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("Cannot copy an empty audio buffer.");
    buffer.name = filename || "audio.mp3";
    return this.client.sendFile("me", { file: buffer, caption, forceDocument: true, workers: 1 });
  }
  isAudio(msg) {
    const doc=msg.media?.document; if(!doc) return false;
    return String(doc.mimeType||"").toLowerCase().startsWith("audio/") || (doc.attributes||[]).some(a=>a.className==="DocumentAttributeAudio");
  }
  filename(title,artist) { return `${title} - ${artist}`.replace(/[<>:"/\\|?*\x00-\x1F]/g,"").replace(/\s+/g," ").trim().slice(0,140)+".mp3"; }
  async close() { if(this.client) { await this.client.disconnect(); this.client=null; } }
}
