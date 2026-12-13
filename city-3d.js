// The city is rendered locally in WebGL. The CSS background remains a fallback.
import * as THREE from './vendor/three.module.min.js';

const container=document.getElementById('city-3d');
const status=document.getElementById('city-3d-status');
const left=document.getElementById('city-camera-left');
const right=document.getElementById('city-camera-right');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
try {
 const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});
 renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));
 renderer.outputColorSpace=THREE.SRGBColorSpace;
 renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.15;
 container.appendChild(renderer.domElement);
 const scene=new THREE.Scene();scene.background=new THREE.Color(0xbde9ed);scene.fog=new THREE.Fog(0xbde9ed,32,95);
 const camera=new THREE.PerspectiveCamera(42,1,.1,140);
 scene.add(new THREE.HemisphereLight(0xe9ffff,0x477d72,2.1));
 const sun=new THREE.DirectionalLight(0xffe2a0,3);sun.position.set(-14,28,12);scene.add(sun);
 const material=(color,metalness=0,roughness=.45)=>new THREE.MeshStandardMaterial({color,metalness,roughness});
 const mint=material(0x92d4c8,.35,.3),glass=material(0x32988f,.65,.23),gold=material(0xffd87f,.7,.25),cream=material(0xe7f4df,.08,.45),road=material(0x326e73,.35,.4);
 function block(w,h,d,mat,x,y,z){const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);m.position.set(x,y,z);scene.add(m);return m}
 function ball(r,mat,x,y,z){const m=new THREE.Mesh(new THREE.SphereGeometry(r,24,16),mat);m.position.set(x,y,z);scene.add(m);return m}
 block(95,.4,100,cream,0,-.3,0);
 block(8,.08,100,road,0,-.05,0);block(90,.09,5,road,0,-.04,-3);
 for(let z=-45;z<50;z+=4)block(.15,.04,2,gold,0,.01,z);
 // Buildings use real geometry and lighting; window strips are modeled, not painted.
 const palette=[glass,mint,material(0x438aa0,.55,.25),material(0xe6b878,.4,.3),material(0xf2b7a0,.35,.32)];
 for(let side of [-1,1])for(let row=0;row<9;row++)for(let col=0;col<3;col++){
  const z=-39+row*9+(col%2)*2,x=side*(8+col*9),h=5+((row*13+col*7+side*2+30)%12),w=4.8+col*.5;
  const mat=palette[(row*3+col+(side+1))%palette.length];block(w,h,5.5,mat,x,h/2,z);
  block(w+.2,.3,5.7,gold,x,h+.1,z);block(w+.35,.35,5.85,cream,x,.18,z);
  for(let floor=2;floor<h-1;floor+=2.2){block(w+.03,.075,5.55,gold,x,floor,z)}
  if((row+col)%3===0){const dome=new THREE.Mesh(new THREE.SphereGeometry(w*.44,24,12,0,Math.PI*2,0,Math.PI/2),mat);dome.position.set(x,h,z);scene.add(dome)}
 }
 // Light rails arc over the avenue.
 for(const offset of [-1.5,1.5]){const curve=new THREE.CatmullRomCurve3([new THREE.Vector3(-24,8,-18+offset),new THREE.Vector3(-12,12,-18+offset),new THREE.Vector3(0,14,-18+offset),new THREE.Vector3(12,12,-18+offset),new THREE.Vector3(24,8,-18+offset)]);scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve,64,.12,8,false),gold))}
 const faceInk=material(0x234849,0,.35),orbColors=[0xffce65,0x93d9c3,0xf5a7a5,0xb8acf2];const citizens=[];
 for(let i=0;i<9;i++){
  const group=new THREE.Group();const body=new THREE.Mesh(new THREE.SphereGeometry(.58,32,24),material(orbColors[i%4],.15,.25));group.add(body);
  for(let x of [-.19,.19]){const eye=new THREE.Mesh(new THREE.SphereGeometry(.075,12,8),faceInk);eye.position.set(x,.08,.525);group.add(eye)}
  const smile=new THREE.Mesh(new THREE.TorusGeometry(.17,.025,8,20,Math.PI),faceInk);smile.rotation.z=Math.PI;smile.position.set(0,-.10,.55);group.add(smile);
  group.position.set(-5.1+(i%2)*10.2,.65,-19+i*4.3);scene.add(group);citizens.push({group,base:group.position.z,phase:i});
 }
 // Rotate the viewpoint with buttons, not the surrounding site navigation.
 let angle=.18,targetAngle=angle,last=0,frame=0,visible=true;
 function resize(){const w=container.clientWidth,h=container.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix()}
 function draw(time=0){frame=0;if(!visible)return;const dt=Math.min((time-last)/1000,.05)||.016;last=time;angle+=(targetAngle-angle)*Math.min(1,dt*4);camera.position.set(Math.sin(angle)*27,15,Math.cos(angle)*27);camera.lookAt(0,5,-10);
  if(!reduced.matches)citizens.forEach(({group,base,phase})=>{group.position.y=.65+Math.sin(time*.002+phase)*.10;group.position.z=base+Math.sin(time*.0004+phase)*1.1});
  renderer.render(scene,camera);if(!reduced.matches||Math.abs(targetAngle-angle)>.001)frame=requestAnimationFrame(draw);
 }
 function start(){if(!frame&&visible){last=0;frame=requestAnimationFrame(draw)}}
 function turn(delta){targetAngle=Math.max(-.55,Math.min(.8,targetAngle+delta));start()}
 left.addEventListener('click',()=>turn(-.18));right.addEventListener('click',()=>turn(.18));
 new ResizeObserver(()=>{resize();start()}).observe(container);
 const observer=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;if(visible){resize();start()}else if(frame){cancelAnimationFrame(frame);frame=0}});observer.observe(container);
 reduced.addEventListener('change',start);
 renderer.domElement.addEventListener('webglcontextlost',event=>{event.preventDefault();visible=false;status.textContent='3D недоступно — показан запасной фон';container.hidden=true;left.disabled=true;right.disabled=true});
 status.textContent='3D-ОБЗОР';resize();start();
} catch(error) {
 container.hidden=true;left.disabled=true;right.disabled=true;status.textContent='3D недоступно — показан запасной фон';
 console.warn('WebGL city unavailable',error);
}
