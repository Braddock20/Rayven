import "dotenv/config";
import express from "express";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { searchTracks, suggestTracks, getTrack } from "./deezer.js";
import { TelegramMusic } from "./telegram.js";
import { SerialQueue } from "./queue.js";

const app=express(), here=path.dirname(fileURLToPath(import.meta.url));
const port=Number(process.env.PORT||3000), timeoutMs=Number(process.env.REQUEST_TIMEOUT_MS||150000);
const maxAudioBytes=Number(process.env.MAX_AUDIO_MB||35)*1024*1024;
const ttlMs=Number(process.env.DOWNLOAD_TTL_MS||900000);
const queue=new SerialQueue(Number(process.env.MAX_QUEUE_SIZE||8)), jobs=new Map();
const telegram=new TelegramMusic({apiId:process.env.TELEGRAM_API_ID,apiHash:process.env.TELEGRAM_API_HASH,
  session:process.env.TELEGRAM_SESSION,botUsername:process.env.TELEGRAM_BOT_USERNAME||"SaveZu_bot",timeoutMs,maxAudioBytes});
app.disable("x-powered-by"); app.set("trust proxy", 1);
// Allow browser-based API clients on other origins to poll jobs and fetch audio.
app.use((req,res,next)=>{
  res.setHeader("Access-Control-Allow-Origin", process.env.CORS_ORIGIN || "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition,Content-Type,Content-Length");
  if(req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json({limit:"64kb"})); app.use(express.static(path.join(here,"../public")));

app.get("/health",async(_req,res)=>{let connected=false;try{connected=!!telegram.client?.connected&&await telegram.client.checkAuthorization();}catch{}
  res.json({ok:true,service:"auren-music-api-lite",telegram:connected?"connected":"not-connected",queue:queue.pending,temporaryDownloads:[...jobs.values()].filter(j=>j.buffer).length});});
app.get("/api/v1/search",async(req,res,next)=>{try{const q=String(req.query.q||"").trim();if(!q)return res.status(400).json({error:"Query parameter q is required."});res.json({query:q,results:await searchTracks(q,Number(req.query.limit||15))});}catch(e){next(e);}});
app.get("/api/v1/suggest",async(req,res,next)=>{try{const q=String(req.query.q||"").trim();if(!q)return res.json({query:"",results:[]});res.json({query:q,results:await suggestTracks(q,8)});}catch(e){next(e);}});
app.get("/api/v1/tracks/:id",async(req,res,next)=>{try{res.json(await getTrack(req.params.id));}catch(e){next(e);}});
app.get("/api/v1/preview/:id",async(req,res,next)=>{try{const t=await getTrack(req.params.id);if(!t.preview)return res.status(404).json({error:"No preview available."});res.redirect(302,t.preview);}catch(e){next(e);}});

// Starts an asynchronous retrieval and returns status/download URLs immediately.
app.get("/api/v1/retrieve/:id",async(req,res,next)=>{try{const track=await getTrack(req.params.id);res.status(202).json(startJob(track,req));}catch(e){next(e);}});
app.post("/api/v1/retrieve",async(req,res,next)=>{try{const b=req.body||{};let track;
  if(b.trackId) track=await getTrack(b.trackId);
  else if(b.track?.title&&b.track?.artist) track={title:String(b.track.title).trim(),artist:String(b.track.artist).trim()};
  else if(b.query) { const parts=String(b.query).trim().split(/\s+-\s+/); if(parts.length<2)return res.status(400).json({error:"For text fallback, use 'Song title - Artist', or send separate track.title and track.artist fields."}); track={title:parts[0],artist:parts.slice(1).join(" - ")}; }
  else return res.status(400).json({error:"Provide trackId, track:{title,artist}, or query:'Song - Artist'."});
  res.status(202).json(startJob(track,req));
}catch(e){next(e);}});

function startJob(track,req){
  const id=randomUUID(),base=`${req.protocol}://${req.get("host")}`;
  const job={id,track:{title:track.title,artist:track.artist},status:"queued",stage:"queued",createdAt:Date.now(),buffer:null,filename:null,mimeType:null,error:null,expiresAt:null};
  jobs.set(id,job);
  queue.run(async()=>{job.status="processing";job.stage="searching";
    try{const audio=await telegram.retrieve(job.track,stage=>job.stage=stage);job.buffer=audio.buffer;job.filename=audio.filename;job.mimeType=audio.mimeType;job.status="completed";job.stage="completed";job.expiresAt=Date.now()+ttlMs;}
    catch(e){job.status="failed";job.stage="failed";job.error=e.message||"Retrieval failed.";job.expiresAt=Date.now()+300000;}
  }).catch(e=>{job.status="failed";job.stage="failed";job.error=e.message||"Queue failed.";job.expiresAt=Date.now()+300000;});
  return {jobId:id,status:job.status,statusUrl:`${base}/api/v1/jobs/${id}`,downloadUrl:`${base}/api/v1/download/${id}`,title:job.track.title,artist:job.track.artist};
}
app.get("/api/v1/jobs/:id",(req,res)=>{const j=jobs.get(req.params.id);if(!j)return res.status(404).json({error:"Job not found or expired."});
  res.json({jobId:j.id,title:j.track.title,artist:j.track.artist,status:j.status,stage:j.stage,error:j.error,
    downloadUrl:j.status==="completed"?`${req.protocol}://${req.get("host")}/api/v1/download/${j.id}`:null,filename:j.filename||null,mimeType:j.mimeType||null,sizeBytes:j.buffer?.length||null,expiresAt:j.expiresAt?new Date(j.expiresAt).toISOString():null});});
app.get("/api/v1/download/:id",(req,res)=>{const j=jobs.get(req.params.id);if(!j)return res.status(404).json({error:"Download not found or expired."});
  if(j.status!=="completed"||!j.buffer)return res.status(409).json({error:"Audio is not ready yet.",status:j.status,stage:j.stage});
  if(Date.now()>j.expiresAt){jobs.delete(j.id);return res.status(410).json({error:"Temporary link expired. Request the song again."});}
  res.set({"Content-Type":j.mimeType||"audio/mpeg","Content-Disposition":`attachment; filename*=UTF-8''${encodeURIComponent(j.filename)}`,
    "Content-Length":String(j.buffer.length),"Cache-Control":"no-store, no-cache, must-revalidate","Access-Control-Allow-Origin":process.env.CORS_ORIGIN||"*"});res.status(200).end(j.buffer);});

setInterval(()=>{const now=Date.now();for(const[id,j]of jobs)if(j.expiresAt&&now>j.expiresAt)jobs.delete(id);},60000).unref();
app.use((err,_req,res,_next)=>{console.error("[request-error]",err?.stack||err);if(!res.headersSent)res.status(err.statusCode||(err.name==="AbortError"?504:502)).json({error:err.message||"Request failed."});});
const server=app.listen(port,()=>{console.log(`Auren Music API listening on ${port}`);telegram.connect().then(()=>console.log("Telegram session connected")).catch(e=>console.error("Telegram not ready:",e.message));});
async function shutdown(signal){console.log(`${signal}: shutting down`);server.close(async()=>{try{await telegram.close();}finally{process.exit(0);}});setTimeout(()=>process.exit(1),10000).unref();}
process.on("SIGTERM",()=>shutdown("SIGTERM"));process.on("SIGINT",()=>shutdown("SIGINT"));
