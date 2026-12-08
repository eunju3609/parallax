const $=id=>document.getElementById(id),status=$('status');
try{
const THREE=await import('three');const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
const scene=new THREE.Scene();scene.background=new THREE.Color(0xe7e8e2);scene.add(new THREE.HemisphereLight(0xffffff,0x999b91,2.4));const sun=new THREE.DirectionalLight(0xffffff,2);sun.position.set(8,15,6);scene.add(sun);scene.add(new THREE.AmbientLight(0xffffff,0.55));
const makeRenderer=host=>{const r=new THREE.WebGLRenderer({antialias:true});r.setPixelRatio(Math.min(devicePixelRatio,1.5));host.append(r.domElement);return r};
const planHost=$('plan'),pr=makeRenderer(planHost),planCam=new THREE.OrthographicCamera(-10,10,10,-10,.01,10000);planCam.up.set(0,0,-1);planCam.layers.enable(1);
const cutPlane=new THREE.Plane(new THREE.Vector3(0,-1,0),1);pr.clippingPlanes=[cutPlane];
const eyes=Array.from({length:3},(_,i)=>({host:$('view'+i),renderer:makeRenderer($('view'+i)),camera:new THREE.PerspectiveCamera(60,1,.025,10000)}));
const loader=new GLTFLoader(),ray=new THREE.Raycaster(),mouse=new THREE.Vector2(),routeGroup=new THREE.Group();scene.add(routeGroup);let model=null,bounds=new THREE.Box3(),span=12,center=new THREE.Vector3(),points=[],lengths=[],total=0,at=0,playing=false,prior=0,sampleActive=false,seq=0;
const numeric=(id,fallback,min=-Infinity,max=Infinity)=>{const n=Number($(id).value);return $(id).value!==''&&Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback};const floor=()=>numeric('floor',0),height=i=>numeric('h'+i,[1.6,.85,1.2][i],.2,3);
const floorPoint=(x,z)=>new THREE.Vector3(x,floor(),z);
let marker=null,heading=null,sectionLines=null;
// Draw the actual intersection of mesh triangles with the horizontal plan cut.
function updateSection(){
 if(sectionLines){scene.remove(sectionLines);sectionLines.geometry.dispose();sectionLines.material.dispose();sectionLines=null;}
 if(!model)return;
 const y=floor()+numeric('cut',1,.2,1000),coords=[],a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();
 model.updateMatrixWorld(true);
 model.traverse(o=>{if(!o.isMesh||!o.geometry?.attributes.position)return;
  const g=o.geometry,pos=g.attributes.position,idx=g.index,box=new THREE.Box3().setFromObject(o);
  if(y<=box.min.y+1e-7||y>=box.max.y-1e-7)return;
  const count=idx?idx.count:pos.count;
  for(let i=0;i+2<count;i+=3){
   a.fromBufferAttribute(pos,idx?idx.getX(i):i).applyMatrix4(o.matrixWorld);
   b.fromBufferAttribute(pos,idx?idx.getX(i+1):i+1).applyMatrix4(o.matrixWorld);
   c.fromBufferAttribute(pos,idx?idx.getX(i+2):i+2).applyMatrix4(o.matrixWorld);
   const hits=[];
   for(const [p,q] of [[a,b],[b,c],[c,a]]){const u=p.y-y,v=q.y-y;if((u<0&&v>=0)||(v<0&&u>=0)){const t=u/(u-v);const x=p.x+(q.x-p.x)*t,z=p.z+(q.z-p.z)*t;if(!hits.some(h=>Math.hypot(h[0]-x,h[1]-z)<1e-7))hits.push([x,z]);}}
   if(hits.length===2)coords.push(hits[0][0],y-.001,hits[0][1],hits[1][0],y-.001,hits[1][1]);
  }
 });
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
 sectionLines=new THREE.LineSegments(g,new THREE.LineBasicMaterial({color:0x273b33,depthTest:false,depthWrite:false}));sectionLines.layers.set(1);sectionLines.renderOrder=1;scene.add(sectionLines);
}
// Supply missing normals on imported meshes; use flat normals for architectural edges.
function ensureNormals(obj){obj.traverse(o=>{if(!o.isMesh||!o.geometry?.attributes.position||o.geometry.attributes.normal)return;const old=o.geometry;const g=old.index?old.toNonIndexed():old.clone();g.computeVertexNormals();o.geometry=g;});}
// Bake a soft, directional architectural palette for the sample. MeshBasicMaterial
// does not depend on GPU lighting, so all four views remain consistently legible.
function styleSample(obj){
 const palette={floor:0xe4e2d8,partition:0xb4b8ae,garden:0xa9c29b,target:0x758f65};
 obj.updateMatrixWorld(true);
 obj.traverse(o=>{if(!o.isMesh)return;const name=o.name.toLowerCase();const base=new THREE.Color(palette[name]??(name.startsWith('column')?0x778078:0xc4c8bd));
  const old=o.geometry;const g=old.index?old.toNonIndexed():old.clone();g.computeVertexNormals();
  const normal=g.attributes.normal,colors=new Float32Array(normal.count*3),n=new THREE.Vector3(),nm=new THREE.Matrix3().getNormalMatrix(o.matrixWorld),light=new THREE.Vector3(.45,.85,.28).normalize();
  for(let i=0;i<normal.count;i++){n.fromBufferAttribute(normal,i).applyMatrix3(nm).normalize();const shade=.68+.32*Math.max(0,n.dot(light));colors[i*3]=base.r*shade;colors[i*3+1]=base.g*shade;colors[i*3+2]=base.b*shade;}
  g.setAttribute('color',new THREE.BufferAttribute(colors,3));o.geometry=g;o.material=new THREE.MeshBasicMaterial({color:0xffffff,vertexColors:true,side:THREE.DoubleSide});
 });
}

function clearRouteObjects(){for(const o of [...routeGroup.children]){routeGroup.remove(o);o.geometry?.dispose();o.material?.dispose()}marker=null;heading=null}
function planOnly(o){o.layers.set(1);routeGroup.add(o);return o}
function rebuild(){clearRouteObjects();lengths=[0];total=0;for(let i=1;i<points.length;i++){total+=points[i].distanceTo(points[i-1]);lengths.push(total)}at=Math.min(at,total);if(points.length){const y=floor()+.13;const coords=points.map(p=>new THREE.Vector3(p.x,y,p.z));if(coords.length>1)planOnly(new THREE.Line(new THREE.BufferGeometry().setFromPoints(coords),new THREE.LineBasicMaterial({color:0x19835d,depthTest:false}))).renderOrder=2;const radius=Math.max(span*.008,.055);for(const p of coords){const m=planOnly(new THREE.Mesh(new THREE.SphereGeometry(radius,12,8),new THREE.MeshBasicMaterial({color:0x19835d,depthTest:false})));m.position.copy(p);m.renderOrder=3}marker=planOnly(new THREE.Mesh(new THREE.SphereGeometry(radius*1.7,14,10),new THREE.MeshBasicMaterial({color:0xe09544,depthTest:false})));marker.renderOrder=4;heading=planOnly(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3(1,0,0)]),new THREE.LineBasicMaterial({color:0xe09544,depthTest:false})));heading.renderOrder=4}$('length').textContent=`${total.toFixed(2)} m / ${points.length} points`;$('play').disabled=total<1e-6;$('seek').disabled=total<1e-6;checkPath();updatePose()}
function pose(d){if(!points.length)return null;if(points.length===1)return {p:points[0],dir:new THREE.Vector3(1,0,0)};let i=1;while(i<lengths.length-1&&lengths[i]<=d)i++;const a=points[i-1],b=points[i],seg=lengths[i]-lengths[i-1];return {p:a.clone().lerp(b,seg>0?Math.min(1,Math.max(0,(d-lengths[i-1])/seg)):0),dir:b.clone().sub(a).normalize()}}
function updatePose(){const q=pose(at),p=q?.p??floorPoint(center.x-span*.3,center.z),dir=q?.dir??new THREE.Vector3(1,0,0);if(marker){marker.position.set(p.x,floor()+.18,p.z);const v=heading.geometry.attributes.position;v.setXYZ(0,p.x,floor()+.18,p.z);v.setXYZ(1,p.x+dir.x*span*.07,floor()+.18,p.z+dir.z*span*.07);v.needsUpdate=true;heading.geometry.computeBoundingSphere()}eyes.forEach(({camera},i)=>{camera.position.set(p.x,floor()+height(i),p.z);camera.lookAt(camera.position.clone().add(dir));$('label'+i).textContent=height(i).toFixed(2)+' m'});$('dist').textContent=at.toFixed(2)+' m';$('seek').value=total?Math.round(at/total*1000):0;$('play').textContent=playing?'Ⅱ 일시정지':'▶ 재생'}
function checkPath(){if(!model||points.length<2){$('warning').textContent='';return}let blocked=0;for(let i=1;i<points.length;i++){const a=points[i-1].clone(),b=points[i].clone();a.y=b.y=floor()+.5;const d=b.clone().sub(a),len=d.length();if(len<1e-6)continue;ray.set(a,d.normalize());ray.near=.005;ray.far=len-.005;if(ray.intersectObject(model,true).length)blocked++}ray.near=0;ray.far=Infinity;$('warning').textContent=blocked?`주의: ${blocked}개 경로 구간에서 높이 0.5m의 중심선이 모델과 교차합니다. 경로를 다시 지정하세요.`:'중심선 간섭 검사: 교차 없음 (높이 0.5m의 단일 선 검사이며 실제 통행 가능성을 보장하지 않습니다).'}
function resize(){const w=planHost.clientWidth,h=planHost.clientHeight;if(w&&h){pr.setSize(w,h,false);const a=w/h,half=Math.max(bounds.isEmpty()?6:bounds.getSize(new THREE.Vector3()).z*.58,(bounds.isEmpty()?12:bounds.getSize(new THREE.Vector3()).x)*.58/a,.3);planCam.left=-half*a;planCam.right=half*a;planCam.top=half;planCam.bottom=-half;planCam.updateProjectionMatrix()}const hf=numeric('fov',75,30,120)*Math.PI/180;for(const {host,renderer,camera} of eyes){const w=host.clientWidth,h=host.clientHeight;if(!w||!h)continue;renderer.setSize(w,h,false);camera.aspect=w/h;camera.fov=2*Math.atan(Math.tan(hf/2)/camera.aspect)*180/Math.PI;camera.updateProjectionMatrix()}}
function setPlan(){planCam.position.set(center.x,bounds.max.y+span+10,center.z);planCam.lookAt(center.x,floor(),center.z);planCam.far=span*100+100;planCam.updateProjectionMatrix();planCam.updateMatrixWorld();cutPlane.constant=floor()+numeric('cut',1,.2,1000);resize();updateSection()}
function defaultPath(){if(!sampleActive)return;points=[[-4,0],[-1,0],[-1,3.4],[0.75,3.4],[0.75,1.8],[3.4,1.8]].map(p=>floorPoint(...p));at=0;playing=false;rebuild()}
function dispose(obj){obj.traverse(o=>{if(o.isMesh){o.geometry?.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material]){if(!m)continue;for(const v of Object.values(m))if(v?.isTexture)v.dispose();m.dispose()}}})}
async function load(buffer,name,isSample){const ticket=++seq;status.textContent='모델 읽는 중…';try{const g=await loader.parseAsync(buffer,'');if(ticket!==seq){dispose(g.scene);return}const next=g.scene;if(isSample)styleSample(next);else ensureNormals(next);next.updateMatrixWorld(true);const b=new THREE.Box3().setFromObject(next);if(b.isEmpty())throw Error('형상이 없는 모델입니다.');if(model){scene.remove(model);dispose(model)}model=next;scene.add(model);bounds.copy(b);b.getCenter(center);const s=b.getSize(new THREE.Vector3());span=Math.max(s.x,s.y,s.z,.1);sampleActive=isSample;$('default').disabled=!isSample;$('floor').value=isSample?0:Number(b.min.y.toFixed(3));points=[];at=0;playing=false;setPlan();rebuild();if(isSample)defaultPath();status.textContent=`불러오기 완료: ${name} / ${s.x.toFixed(2)} × ${s.z.toFixed(2)} × ${s.y.toFixed(2)} m`;}catch(e){if(ticket===seq)status.textContent='모델 오류: '+e.message}}
async function sample(){try{const r=await fetch('./sample.glb');if(!r.ok)throw Error('sample.glb가 같은 폴더에 없습니다.');await load(await r.arrayBuffer(),'sample.glb',true)}catch(e){status.textContent=e.message}}
pr.domElement.addEventListener('pointerup',e=>{if(!model||e.button!==0)return;const r=pr.domElement.getBoundingClientRect();mouse.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(mouse,planCam);const p=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-floor()),new THREE.Vector3());if(!p)return;if(p.x<bounds.min.x||p.x>bounds.max.x||p.z<bounds.min.z||p.z>bounds.max.z){$('warning').textContent='모델 외곽 범위 안에 경로를 지정하세요.';return}if(points.length&&p.distanceTo(points[points.length-1])<.02)return;playing=false;points.push(p);rebuild()});
$('file').onchange=async e=>{const f=e.target.files[0];if(f)try{await load(await f.arrayBuffer(),f.name,false)}catch(err){status.textContent=err.message}e.target.value=''};$('sample').onclick=sample;$('default').onclick=defaultPath;$('undo').onclick=()=>{playing=false;points.pop();rebuild()};$('clear').onclick=()=>{playing=false;points=[];at=0;rebuild()};$('reset').onclick=()=>{at=0;playing=false;updatePose()};$('play').onclick=()=>{if(!total)return;if(at>=total)at=0;playing=!playing;updatePose()};$('seek').oninput=e=>{playing=false;at=total*Number(e.target.value)/1000;updatePose()};$('floor').onchange=()=>{points.forEach(p=>p.y=floor());if(model)setPlan();rebuild()};$('cut').onchange=()=>{cutPlane.constant=floor()+numeric('cut',1,.2,1000);updateSection()};for(let i=0;i<3;i++)$('h'+i).oninput=updatePose;$('fov').oninput=resize;
new ResizeObserver(resize).observe(planHost);eyes.forEach(v=>new ResizeObserver(resize).observe(v.host));resize();updatePose();pr.setAnimationLoop(t=>{const dt=prior?Math.min(.1,(t-prior)/1000):0;prior=t;if(playing){at=Math.min(total,at+dt*Number($('speed').value));if(at>=total)playing=false;updatePose()}if(model){pr.render(scene,planCam);for(const {renderer,camera} of eyes)renderer.render(scene,camera)}});await sample();
}catch(e){status.textContent='3D 실행 오류: '+e.message+' / 인터넷 연결 및 WebGL 지원을 확인하세요.';console.error(e)}
