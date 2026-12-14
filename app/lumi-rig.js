// Experimental cut-out rig. Layers share the original image's coordinate space.
const layerNames=['body','core','arm-left','arm-right','ear-left','ear-right','head'];
// Bounding boxes avoid processing fully transparent pixels on every frame.
const bounds={body:[75,271,383,323],core:[92,175,405,227],'arm-left':[62,241,164,118],'arm-right':[403,265,113,174],'ear-left':[30,20,146,142],'ear-right':[415,10,141,144],head:[123,0,352,285]};
export function loadLumiRig(){
 return Promise.all(layerNames.map(name=>new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve([name,image]);image.onerror=()=>reject(new Error(`Could not load ${name}`));image.src=`assets/lumi-rig-${name}.webp?v=1`}))).then(Object.fromEntries);
}

export function drawLumiRig(ctx,rig,{time,motion,pose,asleep,stroke,nearHeld,heldKind,ballProgress,bite,look}){
 const animated=Boolean(motion),breath=animated?Math.sin(time/850):0;
 const playing=ballProgress!==null&&ballProgress<0.7;
 const delight=pose==='happy'||stroke>20;
 const eating=Boolean(bite)||nearHeld&&heldKind!=='ball';
 const attention=nearHeld||stroke>0||playing||delight||eating;
 const tilt=animated?(Math.sin(time/2200)*0.018+(attention?0.025:0)+(look?.x||0)*0.006):0;
 const leftArm=animated?(Math.sin(time/1150)*0.035+(delight?-0.10:0)):0;
 const rightArm=animated?(Math.sin(time/1300+1)*0.035+(playing?-0.29*Math.sin(Math.PI*ballProgress/0.7):eating?-0.10:0)):0;
 const leftEar=animated?Math.sin(time/1900)*0.045:0,rightEar=animated?Math.sin(time/2100+1)*0.045:0;
 const image=(name)=>{const [x,y,w,h]=bounds[name];ctx.drawImage(rig[name],x,y,w,h,x,y,w,h)};
 const bone=(name,x,y,angle)=>{ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.translate(-x,-y);image(name);ctx.restore()};
 ctx.save();ctx.translate(360,746);ctx.scale(.9,.9+(animated?breath*.004:0));ctx.translate(-591/2,-600);
 image('body');image('core');bone('arm-left',185,278,leftArm);bone('arm-right',432,277,rightArm);
 ctx.save();ctx.translate(295,268);ctx.rotate(tilt);ctx.translate(-295,-268);
 bone('ear-left',150,104,leftEar);bone('ear-right',443,101,rightEar);image('head');
 // Shift a clipped copy of each eye by a few pixels; the head remains one rigged layer.
 if(animated&&!asleep){const dx=look?.x||0,dy=look?.y||0;for(const [x,y] of [[217,148],[369,144]]){ctx.save();ctx.beginPath();ctx.ellipse(x,y,26,27,0,0,Math.PI*2);ctx.clip();ctx.drawImage(rig.head,x-33,y-34,66,68,x-33+dx,y-34+dy,66,68);ctx.restore()}}
 // The eyelid closes progressively rather than swapping the complete character.
 const cycle=time%6100,blink=asleep?1:animated&&cycle<260?Math.sin(Math.PI*cycle/260):0;
 if(blink>0.01){for(const [x,y] of [[217,148],[369,144]]){ctx.save();ctx.beginPath();ctx.ellipse(x,y,32,35,0,0,Math.PI*2);ctx.clip();const g=ctx.createLinearGradient(x,y-35,x,y+35);g.addColorStop(0,'#d8c8a9');g.addColorStop(1,'#f0e2c4');ctx.fillStyle=g;const lower=y-35+70*blink;ctx.fillRect(x-33,y-36,66,Math.max(0,lower-y+36));if(blink>0.1){ctx.strokeStyle='#705949';ctx.lineWidth=3;ctx.lineCap='round';ctx.beginPath();const lineY=Math.min(lower-2,y+5);ctx.moveTo(x-22,lineY);ctx.quadraticCurveTo(x,lineY+9,x+22,lineY);ctx.stroke()}ctx.restore()}}
 if(eating){const phase=animated&&bite?Math.abs(Math.sin((time-bite.started)/135)):0.65;ctx.fillStyle='#694036';ctx.beginPath();ctx.ellipse(300,210,15,3+phase*5,0,0,Math.PI*2);ctx.fill()}
 ctx.restore();ctx.restore();
}
