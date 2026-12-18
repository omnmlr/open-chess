// This worker performs untrusted JPEG decoding away from the helper event
// loop. The parent supplies byte, time, memory and dimension bounds; there
// are no network, profile, filesystem or image-URL arguments to this worker.
import {parentPort,workerData} from 'node:worker_threads';
import jpeg from 'jpeg-js';
const SIZE=48,MAX_INPUT=128*1024,MAX_OUTPUT=2048,MAX_DIM=512;

// Inspect the encoded SOF (start-of-frame) segment before allocating decoded
// pixels. Support ordinary grayscale/RGB baseline or progressive JPEG only.
function frameInfo(bytes){
  if(bytes.length<16||bytes.length>MAX_INPUT||bytes[0]!==0xff||bytes[1]!==0xd8||bytes.at(-2)!==0xff||bytes.at(-1)!==0xd9)return null;
  const b=Buffer.from(bytes);let i=2,info=null;
  while(i+4<=b.length){
    if(b[i++]!==0xff)return null;
    while(b[i]===0xff)i++;
    const marker=b[i++];
    if(marker===0xda)return info; // scan start; decode validates entropy stream
    if(!marker||marker===0xd8||marker===0xd9||marker===0x01||marker>=0xd0&&marker<=0xd7||i+2>b.length)return null;
    const length=b.readUInt16BE(i);
    if(length<2||i+length>b.length)return null;
    const sof=marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker);
    if(sof){
      if(info||![0xc0,0xc2].includes(marker)||length<11||b[i+2]!==8)return null;
      const height=b.readUInt16BE(i+3),width=b.readUInt16BE(i+5),components=b[i+7];
      if(![1,3].includes(components)||length!==8+3*components||width<1||height<1||width>MAX_DIM||height>MAX_DIM)return null;
      info={width,height};
    }
    i+=length;
  }
  return null;
}
function thumbnail(source){
  const expected=frameInfo(source);
  if(!expected)return null;
  const decoded=jpeg.decode(source,{useTArray:true,formatAsRGBA:true,tolerantDecoding:false,maxResolutionInMP:.27,maxMemoryUsageInMB:12});
  if(decoded.width!==expected.width||decoded.height!==expected.height||decoded.data.length!==decoded.width*decoded.height*4)return null;
  // Center crop to a square. Use bilinear color sampling so the UI isn't
  // forced to preserve the provider's large or metadata-bearing image.
  const extent=Math.min(decoded.width,decoded.height),x0=(decoded.width-extent)/2,y0=(decoded.height-extent)/2;
  const raw=new Uint8Array(SIZE*SIZE*4);
  for(let y=0;y<SIZE;y++)for(let x=0;x<SIZE;x++){
    const sx=Math.max(0,Math.min(decoded.width-1,x0+(x+.5)*extent/SIZE-.5));
    const sy=Math.max(0,Math.min(decoded.height-1,y0+(y+.5)*extent/SIZE-.5));
    const ax=Math.floor(sx),ay=Math.floor(sy),bx=Math.min(decoded.width-1,ax+1),by=Math.min(decoded.height-1,ay+1),dx=sx-ax,dy=sy-ay;
    const ix=(y*SIZE+x)*4;
    for(let c=0;c<3;c++)raw[ix+c]=Math.round((1-dy)*((1-dx)*decoded.data[(ay*decoded.width+ax)*4+c]+dx*decoded.data[(ay*decoded.width+bx)*4+c])+dy*((1-dx)*decoded.data[(by*decoded.width+ax)*4+c]+dx*decoded.data[(by*decoded.width+bx)*4+c]));
    raw[ix+3]=255;
  }
  // Fresh encoded pixels, no original EXIF, comments or upstream metadata.
  for(const quality of [65,48,32,18]){
    const out=jpeg.encode({width:SIZE,height:SIZE,data:raw},quality).data;
    const shape=frameInfo(out);
    if(out.length<=MAX_OUTPUT&&shape?.width===SIZE&&shape?.height===SIZE)return Buffer.from(out).toString('base64');
  }
  return null;
}
try{parentPort.postMessage(thumbnail(new Uint8Array(workerData)));}catch{parentPort.postMessage(null);}
