import { TelegramClient, Api } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { bestButton, flattenButtons, parseBotTrackLabel } from "./matching.js";
import { messageFingerprint, isNewOrEditedMessage } from "./message-state.js";
import { matchesAudioMetadata, durationMatches, mayAcceptAudio, arrivedAfterSelection } from "./audio-validation.js";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class TelegramMusic {
  constructor({apiId,apiHash,session,botUsername,timeoutMs,maxAudioBytes,workerId=0}) {
    this.apiId=Number(apiId); this.apiHash=apiHash; this.sessionString=session;
    this.botUsername=String(botUsername || "SaveZu_bot").replace(/^@/, "");
    this.timeoutMs=timeoutMs; this.maxAudioBytes=maxAudioBytes; this.client=null; this.connecting=null; this.workerId=workerId;
  }
  async connect() {
    if (this.client?.connected) return;
    if (this.connecting) return this.connecting;
    this.connecting=(async()=>{
      if(!this.apiId||!this.apiHash||!this.sessionString) throw new Error("Telegram credentials are not configured.");
      const client=new TelegramClient(new StringSession(this.sessionString),this.apiId,this.apiHash,{connectionRetries:5,requestRetries:2,autoReconnect:true});
      await client.connect();
      if(!(await client.checkAuthorization())) { await client.disconnect(); throw new Error(`Telegram worker ${this.workerId+1} is not authorized.`); }
      this.client=client;
    })();
    try { await this.connecting; } finally { this.connecting=null; }
  }
  async searchResults(query,botOverride=null,searchTimeoutMs=Math.min(this.timeoutMs,18000)) {
    await this.connect();
    const bot=String(botOverride || this.botUsername).replace(/^@/, "");
    const peer=await this.client.getInputEntity(bot);
    const baselineMessages=await this.client.getMessages(peer,{limit:50});
    const baseline=new Map(baselineMessages.map(msg=>[msg.id,messageFingerprint(msg)]));
    const firstId=Math.max(0,...baselineMessages.map(m=>m.id||0));
    const started=Date.now();
    await this.client.sendMessage(peer,{message:String(query||"").trim()});
    const found=new Map();
    while(Date.now()-started<searchTimeoutMs) {
      const messages=await this.client.getMessages(peer,{limit:50});
      for(const msg of [...messages].reverse()) {
        if(!msg || !isNewOrEditedMessage(msg,baseline,firstId)) continue;
        const labels=flattenButtons(msg.replyMarkup?.rows||[]).map(b=>String(b?.text||"").trim()).filter(Boolean);
        // Prefer any external image URL on the message (webpage preview / caption links).
        let thumb=null;
        try {
          const media=msg.media;
          const web=media?.webpage;
          thumb = web?.photo
            ? null // gramJS photo needs download; skip binary here
            : null;
          const text=String(msg.message||"");
          const urlMatch=text.match(/https?:\/\/\S+\.(?:jpg|jpeg|png|webp)(?:\?\S*)?/i)
            || text.match(/https?:\/\/cdn-images\.dzcdn\.net\/\S+/i)
            || text.match(/https?:\/\/i\.scdn\.co\/\S+/i)
            || text.match(/https?:\/\/img\.youtube\.com\/\S+/i);
          if(urlMatch) thumb=urlMatch[0].replace(/[)>\]]+$/,"");
        } catch(_) {}
        for(const label of labels) {
          const parsed=parseBotTrackLabel(label,bot);
          if(!parsed) continue;
          const key=parsed.label.toLowerCase();
          if(!found.has(key)) found.set(key,{...parsed,provider:bot,source:"telegram",thumbnail:thumb||null,cover:thumb||null});
        }
      }
      if(found.size) break;
      await sleep(220);
    }
    console.log(`[telegram:${this.workerId+1}:${bot}] Search-only found ${found.size} candidate(s) for: ${query}`);
    return [...found.values()];
  }

  async retrieve(track,onStage=()=>{},botOverride=null) {
    await this.connect();
    const title=String(track.title||"").trim(), artist=String(track.artist||"").trim();
    if(!title||!artist) throw new Error("Both song title and artist are required.");
    const query=String(track.searchQuery || `${title} ${artist}`).replace(/\s+/g," ").trim();
    const bot=String(botOverride || this.botUsername).replace(/^@/, ""), started=Date.now();
    const peer=await this.client.getInputEntity(bot);

    // Snapshot recent messages before sending. Some bot flows EDIT an existing
    // result message instead of creating a new message ID. Detect both forms.
    const baselineMessages=await this.client.getMessages(peer,{limit:60});
    const baseline=new Map(baselineMessages.map(msg=>[msg.id,messageFingerprint(msg)]));
    const firstId=Math.max(0,...baselineMessages.map(m=>m.id||0));
    console.log(`[telegram:${this.workerId+1}] Sending search: ${query}; baseline=${baseline.size}; latest=${firstId}`);
    onStage("searching");
    await this.client.sendMessage(peer,{message:query});

    let clicked=false, clickedAt=0, clickedMessageId=null, maxMessageIdAtClick=0, selectedLabel="", selectedDuration=null, lastProgressLog=0;
    let awaitingReselect=false, sourceSwitchMessageId=null, sourceSwitchFingerprint=null;
    const sourceAttempts=new Set();
    const paginationClicks=new Set();
    const processed=new Map();
    while(Date.now()-started<this.timeoutMs) {
      const messages=await this.client.getMessages(peer,{limit:60});
      for(const msg of [...messages].reverse()) {
        if(!msg) continue;
        const fp=messageFingerprint(msg);
        if(!isNewOrEditedMessage(msg,baseline,firstId)) continue;
        if(processed.get(msg.id)===fp && !(msg.media?.document&&this.isAudio(msg))) continue;
        processed.set(msg.id,fp);
        const rows=msg.replyMarkup?.rows||[];
        const buttons=flattenButtons(rows);
        if(msg.message) console.log(`[telegram:${this.workerId+1}] Message ${msg.id}: ${String(msg.message).slice(0,260).replace(/\s+/g," ")}`);
        if(buttons.length) console.log(`[telegram:${this.workerId+1}] Buttons ${msg.id}: ${buttons.map(b=>String(b.text||"")).join(" | ")}`);

        // Some providers expose multiple download channels after a track is selected.
        // If the preferred channel reports an outage, switch automatically to the next
        // available channel instead of failing the entire provider transaction.
        const messageText=String(msg.message||"");
        if(clicked && /temporarily unavailable|not available|unavailable|try again later|failed to fetch|no results from|choose (?:a )?(?:different )?(?:channel|source)|select (?:a )?(?:different )?(?:channel|source)/i.test(messageText)) {
          const sourceMessages=[msg,...messages].filter(sourceMsg=>sourceMsg && (sourceMsg.id===msg.id || isNewOrEditedMessage(sourceMsg,baseline,firstId)));
          const sourceChoices=sourceMessages.flatMap(sourceMsg=>flattenButtons(sourceMsg.replyMarkup?.rows||[]).map(button=>({button,msgId:sourceMsg.id,sourceMsg})));
          const usable=sourceChoices.filter(item=>item.button.data!=null && /deezer|soundcloud|\bvk\b|youtube|spotify|telegram|audio|channel|source/i.test(String(item.button.text||"")));
          const selected=usable.find(item=>!sourceAttempts.has(String(item.button.text||"").trim().toLowerCase()));
          if(selected) {
            const sourceLabel=String(selected.button.text||"").trim();
            sourceAttempts.add(sourceLabel.toLowerCase());
            console.warn(`[telegram:${this.workerId+1}:${bot}] Source unavailable; switching to ${sourceLabel}. The track must be selected again after the channel switch.`);
            try {
              const switchStarted=Date.now();
              await this.client.invoke(new Api.messages.GetBotCallbackAnswer({peer,msgId:selected.msgId,data:selected.button.data}));
              console.log(`[telegram:${this.workerId+1}:${bot}] Channel callback completed in ${Date.now()-switchStarted}ms.`);
              clicked=false; clickedAt=0; clickedMessageId=null; maxMessageIdAtClick=0; awaitingReselect=true;
              sourceSwitchMessageId=selected.msgId;
              sourceSwitchFingerprint=messageFingerprint(selected.sourceMsg);
              onStage("switching_source_reselect_required");
            } catch(error) {
              console.warn(`[telegram:${this.workerId+1}:${bot}] Source switch ${sourceLabel} failed: ${error?.message||error}`);
              throw new Error(`Could not switch to ${sourceLabel}: ${error?.message||error}`);
            }
            break;
          }
          if(usable.length===0) console.warn(`[telegram:${this.workerId+1}:${bot}] Source error detected but no actionable channel buttons were found.`);
        }

        if(!clicked && !awaitingReselect && buttons.length) {
          const more=buttons.find(button=>/more tracks|next page|next results/i.test(String(button.text||"")) && button.data!=null);
          const key=`${msg.id}:${String(more?.text||"")}`;
          if(more && !paginationClicks.has(key)) {
            paginationClicks.add(key);
            console.log(`[telegram:${this.workerId+1}:${bot}] No match on current page; requesting more results.`);
            try { await this.client.invoke(new Api.messages.GetBotCallbackAnswer({peer,msgId:msg.id,data:more.data})); onStage("loading_more_results"); }
            catch(error) { console.warn(`[telegram:${this.workerId+1}:${bot}] Pagination callback failed: ${error?.message||error}`); }
          }
        }

        if(msg.media?.document&&this.isAudio(msg)) {
          // Some search replies append a default/preview audio file. Never
          // accept media until Auren has clicked the exact matched result.
          const messageTime = Number(msg.date || 0) * 1000;
          const afterSelection = arrivedAfterSelection({
            messageId: msg.id, maxMessageIdAtClick, selectedMessageId: clickedMessageId,
            editDate: msg.editDate, clickedAt
          });
          if (!clicked || !afterSelection || !mayAcceptAudio({clicked,clickedAt,messageTime})) {
            console.log(`[telegram:${this.workerId+1}:${bot}] Ignoring unsolicited/pre-selection audio in message ${msg.id}.`);
            continue;
          }
          const metadata = this.audioMetadata(msg);
          if (!matchesAudioMetadata({title, artist}, metadata)) {
            console.warn(`[telegram:${this.workerId+1}:${bot}] Rejected audio metadata mismatch: ${JSON.stringify(metadata)}; selected=${selectedLabel}`);
            continue;
          }
          if (!durationMatches(selectedDuration, metadata.duration)) {
            console.warn(`[telegram:${this.workerId+1}:${bot}] Rejected duration mismatch: list=${selectedDuration}s file=${metadata.duration}s; selected=${selectedLabel}`);
            continue;
          }
          console.log(`[telegram:${this.workerId+1}:${bot}] Selected-result audio detected in message ${msg.id}; metadata=${JSON.stringify(metadata)}`);
          onStage("receiving");
          // Parallel chunks reduce Telegram file transfer time where supported.
          const bytes=await this.client.downloadMedia(msg,{workers:4});
          const buffer=Buffer.from(bytes||[]);
          if(!buffer.length) { console.warn(`[telegram:${this.workerId+1}] Empty audio response; retrying poll.`); continue; }
          if(buffer.length>this.maxAudioBytes) throw new Error(`Audio exceeds ${Math.round(this.maxAudioBytes/1048576)} MB limit.`);
          const filename=this.filename(title,artist);
          onStage("audio_ready");
          return {buffer,filename,mimeType:msg.media.document.mimeType||"audio/mpeg",selectedLabel,workerId:this.workerId,provider:bot,duration:metadata.duration};
        }

        if(!clicked&&buttons.length) {
          const isFreshAfterSourceSwitch = !awaitingReselect || msg.id !== sourceSwitchMessageId || fp !== sourceSwitchFingerprint;
          if (!isFreshAfterSourceSwitch) continue;
          const match=bestButton({title,artist},rows);
          if(match) {
            onStage(awaitingReselect ? "reselecting_after_channel_switch" : "selecting");
            console.log(`[telegram:${this.workerId+1}:${bot}] ${awaitingReselect ? "Re-selecting" : "Selecting"} ${match.label} (title=${match.titleScore.toFixed(2)}, artist=${match.artistScore.toFixed(2)}, score=${match.score.toFixed(2)})`);
            try {
              const clickStarted=Date.now();
              const answer=await this.client.invoke(new Api.messages.GetBotCallbackAnswer({peer,msgId:msg.id,data:match.button.data}));
              console.log(`[telegram:${this.workerId+1}:${bot}] Track callback completed in ${Date.now()-clickStarted}ms.`);
              console.log(`[telegram:${this.workerId+1}] Callback accepted; alert=${Boolean(answer?.alert)} message=${String(answer?.message||"").slice(0,160)}`);
            } catch(error) {
              console.error(`[telegram:${this.workerId+1}] Callback failed:`,error?.message||error);
              throw new Error(`Matched "${match.label}" but Telegram rejected its button: ${error?.message||"unknown callback error"}`);
            }
            clicked=true; clickedAt=Date.now(); clickedMessageId=msg.id;
            maxMessageIdAtClick=Math.max(0,...messages.map(item=>Number(item?.id||0)));
            selectedLabel=match.label;
            selectedDuration=this.findDuration(msg.message, match.label);
            awaitingReselect=false; sourceSwitchMessageId=null; sourceSwitchFingerprint=null;
            console.log(`[telegram:${this.workerId+1}:${bot}] Selected result duration hint=${selectedDuration ?? "unknown"}s`);
            onStage("waiting_for_audio");
          } else {
            const ranked=buttons.map(b=>String(b.text||"")).filter(Boolean);
            console.warn(`[telegram:${this.workerId+1}:${bot}] No confident match for "${title}" by "${artist}". Candidates: ${ranked.join(" || ")}`);
          }
        }
      }
      if(Date.now()-lastProgressLog>10000) {
        lastProgressLog=Date.now();
        console.log(`[telegram:${this.workerId+1}] Waiting; clicked=${clicked}; elapsed=${Math.round((Date.now()-started)/1000)}s`);
      }
      await sleep(clicked?220:280);
    }
    if(awaitingReselect) throw new Error(`Channel switch succeeded but the bot did not return a tracklist for re-selection: ${sourceAttempts.size} channel(s) tried.`);
    if(!clicked) throw new Error(`Search results arrived but no sufficiently confident title+artist match was found for "${title}" by "${artist}". Inspect candidate labels in Render logs.`);
    throw new Error(`Telegram accepted "${selectedLabel}", but no audio document arrived before timeout.`);
  }
  async copyToSavedMessages(buffer,filename,caption="Auren Music API") {
    await this.connect();
    if(!Buffer.isBuffer(buffer)||!buffer.length) throw new Error("Cannot copy an empty audio buffer.");
    buffer.name=filename||"audio.mp3";
    return this.client.sendFile("me",{file:buffer,caption,forceDocument:true,workers:2});
  }
  audioMetadata(msg) {
    const doc=msg.media?.document;
    const attrs=doc?.attributes||[];
    const audio=attrs.find(a=>a.className==="DocumentAttributeAudio");
    const file=attrs.find(a=>a.className==="DocumentAttributeFilename");
    return {
      title:String(audio?.title||""), performer:String(audio?.performer||""),
      duration:Number(audio?.duration||0)||null, filename:String(file?.fileName||"")
    };
  }
  findDuration(message,label) {
    const norm=s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
    const expected=norm(label).replace(/^#\d+ /,"");
    for (const line of String(message||"").split(/\r?\n/)) {
      const normalized=norm(line);
      if (expected && normalized.includes(expected)) {
        const match=line.match(/(?:^|\D)(\d{1,2}):(\d{2})(?:\D|$)/);
        if(match) return Number(match[1])*60+Number(match[2]);
      }
    }
    return null;
  }
  isAudio(msg) {
    const doc=msg.media?.document;if(!doc)return false;
    return String(doc.mimeType||"").toLowerCase().startsWith("audio/")||(doc.attributes||[]).some(a=>a.className==="DocumentAttributeAudio");
  }
  filename(title,artist) { return `${title} - ${artist}`.replace(/[<>:"/\\|?*\x00-\x1F]/g,"").replace(/\s+/g," ").trim().slice(0,140)+".mp3"; }
  async close(){if(this.client){await this.client.disconnect();this.client=null;}}
}
