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
function rebuild(){clearRouteObjects();lengths=[0];total=0;for(let i=1;i<points.length;i++){total+=points[i].distanceTo(points[i-1]);lengths.push(total)}at=Math.min(at,total);if(points.length){const y=floor()+.13;const coords=points.map(p=>new THREE.Vector3(p.x,y,p.z));if(coords.length>1)planOnly(new THREE.Line(new THREE.BufferGeometry().setFromPoints(coords),new THREE.LineBasicMaterial({color:0x19835d,depthTest:false}))).renderOrder=2;const radius=Math.max(span*.008,.055);for(const p of coords){const m=planOnly(new THREE.Mesh(new THREE.SphereGeometry(radius,12,8),new THREE.MeshBasicMaterial({color:0x19835d,depthTest:false})));m.position.copy(p);m.renderOrder=3}marker=planOnly(new THREE.Mesh(new THREE.SphereGeometry(radius*1.7,14,10),new THREE.MeshBasicMaterial({color:0xe09544,depthTest:false})));marker.renderOrder=4;heading=planOnly(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3(1,0,0)]),new THREE.LineBasicMaterial({color:0xe09544,depthTest:false})));heading.renderOrder=4}$('length').textContent=`${total.toFixed(2)} m / ${points.length} points`;$('play').disabled=total<1e-6;$('seek').disabled=total<1e-6;checkPath();clearAnalysis();updatePose()}
function pose(d){if(!points.length)return null;if(points.length===1)return {p:points[0],dir:new THREE.Vector3(1,0,0)};let i=1;while(i<lengths.length-1&&lengths[i]<=d)i++;const a=points[i-1],b=points[i],seg=lengths[i]-lengths[i-1];return {p:a.clone().lerp(b,seg>0?Math.min(1,Math.max(0,(d-lengths[i-1])/seg)):0),dir:b.clone().sub(a).normalize()}}
function updatePose(){const q=pose(at),p=q?.p??floorPoint(center.x-span*.3,center.z),dir=q?.dir??new THREE.Vector3(1,0,0);if(marker){marker.position.set(p.x,floor()+.18,p.z);const v=heading.geometry.attributes.position;v.setXYZ(0,p.x,floor()+.18,p.z);v.setXYZ(1,p.x+dir.x*span*.07,floor()+.18,p.z+dir.z*span*.07);v.needsUpdate=true;heading.geometry.computeBoundingSphere()}eyes.forEach(({camera},i)=>{camera.position.set(p.x,floor()+height(i),p.z);camera.lookAt(camera.position.clone().add(dir));$('label'+i).textContent=height(i).toFixed(2)+' m'});$('dist').textContent=at.toFixed(2)+' m';$('seek').value=total?Math.round(at/total*1000):0;$('play').textContent=playing?'Ⅱ 일시정지':'▶ 재생';updateAnalysisReadout()}
function checkPath(){if(!model||points.length<2){$('warning').textContent='';return}let blocked=0;for(let i=1;i<points.length;i++){const a=points[i-1].clone(),b=points[i].clone();a.y=b.y=floor()+.5;const d=b.clone().sub(a),len=d.length();if(len<1e-6)continue;ray.set(a,d.normalize());ray.near=.005;ray.far=len-.005;if(ray.intersectObject(model,true).length)blocked++}ray.near=0;ray.far=Infinity;$('warning').textContent=blocked?`주의: ${blocked}개 경로 구간에서 높이 0.5m의 중심선이 모델과 교차합니다. 경로를 다시 지정하세요.`:'중심선 간섭 검사: 교차 없음 (높이 0.5m의 단일 선 검사이며 실제 통행 가능성을 보장하지 않습니다).'}
function resize(){const w=planHost.clientWidth,h=planHost.clientHeight;if(w&&h){pr.setSize(w,h,false);const a=w/h,half=Math.max(bounds.isEmpty()?6:bounds.getSize(new THREE.Vector3()).z*.58,(bounds.isEmpty()?12:bounds.getSize(new THREE.Vector3()).x)*.58/a,.3);planCam.left=-half*a;planCam.right=half*a;planCam.top=half;planCam.bottom=-half;planCam.updateProjectionMatrix()}const hf=numeric('fov',75,30,120)*Math.PI/180;for(const {host,renderer,camera} of eyes){const w=host.clientWidth,h=host.clientHeight;if(!w||!h)continue;renderer.setSize(w,h,false);const newAspect=w/h;if(Math.abs(camera.aspect-newAspect)>0.005&&results)clearAnalysis('화면 비율이 변경되었습니다. 다시 분석하세요.');camera.aspect=newAspect;camera.fov=2*Math.atan(Math.tan(hf/2)/camera.aspect)*180/Math.PI;camera.updateProjectionMatrix()}}
function setPlan(){planCam.position.set(center.x,bounds.max.y+span+10,center.z);planCam.lookAt(center.x,floor(),center.z);planCam.far=span*100+100;planCam.updateProjectionMatrix();planCam.updateMatrixWorld();cutPlane.constant=floor()+numeric('cut',1,.2,1000);resize();updateSection()}
function defaultPath(){if(!sampleActive)return;points=[[-4,0],[-1,0],[-1,3.4],[0.75,3.4],[0.75,1.8],[3.4,1.8]].map(p=>floorPoint(...p));at=0;playing=false;rebuild()}
function dispose(obj){obj.traverse(o=>{if(o.isMesh){o.geometry?.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material]){if(!m)continue;for(const v of Object.values(m))if(v?.isTexture)v.dispose();m.dispose()}}})}
async function load(buffer,name,isSample){const ticket=++seq;status.textContent='모델 읽는 중…';try{const g=await loader.parseAsync(buffer,'');if(ticket!==seq){dispose(g.scene);return}const next=g.scene;if(isSample)styleSample(next);else ensureNormals(next);next.updateMatrixWorld(true);const b=new THREE.Box3().setFromObject(next);if(b.isEmpty())throw Error('형상이 없는 모델입니다.');selectMode(false);setTarget(null);if(model){scene.remove(model);dispose(model)}model=next;scene.add(model);bounds.copy(b);b.getCenter(center);const s=b.getSize(new THREE.Vector3());span=Math.max(s.x,s.y,s.z,.1);sampleActive=isSample;$('default').disabled=!isSample;$('floor').value=isSample?0:Number(b.min.y.toFixed(3));points=[];at=0;playing=false;setPlan();rebuild();if(isSample){defaultPath();let sampleTarget=null;model.traverse(o=>{if(o.isMesh&&o.name.toLowerCase()==='target')sampleTarget=o;});setTarget(sampleTarget);}status.textContent=`불러오기 완료: ${name} / ${s.x.toFixed(2)} × ${s.z.toFixed(2)} × ${s.y.toFixed(2)} m`;}catch(e){if(ticket===seq)status.textContent='모델 오류: '+e.message}}
async function sample(){try{const r=await fetch('./sample.glb');if(!r.ok)throw Error('sample.glb가 같은 폴더에 없습니다.');await load(await r.arrayBuffer(),'sample.glb',true)}catch(e){status.textContent=e.message}}

// v0.4: measure line-of-sight to area-distributed samples on a selected mesh.
let target=null,targetSamples=[],targetBox=null,picking=false,results=null,analysisToken=0;
const names=['ADULT','CHILD','WHEELCHAIR'],colors=['#628775','#bf8c55','#7896ac'];
const sightRay=new THREE.Raycaster();
const formatM=x=>x==null?'미가시':x.toFixed(2)+' m';
function clearAnalysis(message='조건이 변경되었습니다. 다시 분석하세요.'){
 analysisToken++;results=null;invalidateStory();$('run').disabled=!target||total<.02;$('csv').disabled=true;$('analysisStatus').textContent=message;
 for(let i=0;i<3;i++){$('first'+i).textContent='—';$('rate'+i).textContent='—';} $('gap').textContent='—';drawChart();
}
function targetSurface(mesh){
 const g=mesh.geometry,p=g?.attributes.position,idx=g?.index;if(!p)return [];
 mesh.updateWorldMatrix(true,false);const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),ab=new THREE.Vector3(),ac=new THREE.Vector3();
 const tris=[],count=idx?idx.count:p.count;let area=0;
 for(let k=0;k+2<count;k+=3){const ids=[k,k+1,k+2].map(i=>idx?idx.getX(i):i);a.fromBufferAttribute(p,ids[0]).applyMatrix4(mesh.matrixWorld);b.fromBufferAttribute(p,ids[1]).applyMatrix4(mesh.matrixWorld);c.fromBufferAttribute(p,ids[2]).applyMatrix4(mesh.matrixWorld);const w=ab.subVectors(b,a).cross(ac.subVectors(c,a)).length()*.5;if(w>1e-10){area+=w;tris.push({ids,end:area});}}
 if(!area)return [];const samples=[];let t=0;
 for(let k=0;k<48;k++){const q=(k+.5)*area/48;while(t<tris.length-1&&tris[t].end<q)t++;const ids=tris[t].ids;a.fromBufferAttribute(p,ids[0]).applyMatrix4(mesh.matrixWorld);b.fromBufferAttribute(p,ids[1]).applyMatrix4(mesh.matrixWorld);c.fromBufferAttribute(p,ids[2]).applyMatrix4(mesh.matrixWorld);const u=Math.sqrt(((k+1)*.61803398875)%1),v=((k+1)*.41421356237)%1;samples.push(a.clone().multiplyScalar(1-u).addScaledVector(b,u*(1-v)).addScaledVector(c,u*v));}return samples;
}
function setTarget(mesh){
 if(targetBox){scene.remove(targetBox);targetBox.geometry.dispose();targetBox.material.dispose();targetBox=null;}
 target=mesh||null;targetSamples=target?targetSurface(target):[];if(!targetSamples.length)target=null;
 if(target){targetBox=new THREE.Box3Helper(new THREE.Box3().setFromObject(target),0xe09544);targetBox.layers.set(1);targetBox.material.depthTest=false;targetBox.renderOrder=5;scene.add(targetBox);}
 $('targetName').textContent=target?(target.name||'선택한 메시')+' / '+targetSamples.length+' 표본점':'선택된 대상 없음';
 clearAnalysis(target?'대상이 설정되었습니다. 분석을 실행하세요.':'3D 시점에서 분석할 대상을 선택하세요.');
}
function selectMode(on){picking=on;$('pick').textContent=on?'선택 취소':'3D 화면에서 대상 선택';$('pick').setAttribute('aria-pressed',String(on));eyes.forEach(e=>e.host.style.cursor=on?'crosshair':'');if(on){playing=false;updatePose();$('analysisStatus').textContent='세 시점 중 하나에서 원하는 물체를 클릭하세요.';}}
for(const eye of eyes)eye.renderer.domElement.addEventListener('pointerup',e=>{if(!picking||!model||e.button!==0)return;const b=eye.renderer.domElement.getBoundingClientRect();const m=new THREE.Vector2((e.clientX-b.left)/b.width*2-1,1-(e.clientY-b.top)/b.height*2);eye.camera.updateMatrixWorld(true);sightRay.setFromCamera(m,eye.camera);sightRay.near=0;sightRay.far=eye.camera.far;const hit=sightRay.intersectObject(model,true).find(h=>h.object.isMesh);if(hit){selectMode(false);setTarget(hit.object);}else $('analysisStatus').textContent='모델 표면을 클릭하세요.';});
function rateAt(d,i){
 const q=pose(d);if(!q||!targetSamples.length)return 0;
 const origin=new THREE.Vector3(q.p.x,floor()+height(i),q.p.z),forward=q.dir.clone().setY(0).normalize();if(forward.lengthSq()<.5)return 0;
 const right=new THREE.Vector3().crossVectors(forward,new THREE.Vector3(0,1,0));const tanH=Math.tan(numeric('fov',75,30,120)*Math.PI/360),tanV=tanH/eyes[i].camera.aspect;let hits=0;
 for(const p of targetSamples){const delta=p.clone().sub(origin),distance=delta.length(),z=delta.dot(forward);if(z<=.025||Math.abs(delta.dot(right))>z*tanH||Math.abs(delta.y)>z*tanV)continue;
  const eps=Math.max(.001,distance*1e-5);sightRay.set(origin,delta.normalize());sightRay.near=.001;sightRay.far=Math.max(.001,distance-eps);
  // A hit before the sampled surface (including self-occlusion) blocks visibility.
  if(!sightRay.intersectObject(model,true).length)hits++;
 }return hits/targetSamples.length*100;
}
function updateAnalysisReadout(){if(!results||total<.02)return;const k=Math.min(results.rows.length-1,Math.max(0,Math.round(at/total*(results.rows.length-1))));for(let i=0;i<3;i++)$('rate'+i).textContent=results.rows[k].rates[i].toFixed(1)+'%';drawChart();}
function drawChart(){const svg=$('visibilityChart');if(!svg)return;const W=720,H=175,L=42,R=16,T=13,B=30,plotW=W-L-R,plotH=H-T-B;let content='';for(const n of [0,25,50,75,100]){const y=T+(100-n)/100*plotH;content+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" stroke="#aab0a5" opacity=".32"/><text x="${L-7}" y="${y+4}" text-anchor="end" fill="currentColor" font-size="10">${n}%</text>`;}
 if(results){for(let i=0;i<3;i++){const pts=results.rows.map(r=>`${L+r.d/total*plotW},${T+(100-r.rates[i])/100*plotH}`).join(' ');content+=`<polyline points="${pts}" stroke="${['#d6f779','#f3ac78','#91bafa'][i]}" stroke-width="2" fill="none"/>`;const first=results.first[i];if(first!=null){const x=L+first/total*plotW;content+=`<line x1="${x}" x2="${x}" y1="${T}" y2="${T+plotH}" stroke="${['#d6f779','#f3ac78','#91bafa'][i]}" stroke-dasharray="3 4" opacity=".65"/>`;}}const x=L+at/total*plotW;content+=`<line x1="${x}" x2="${x}" y1="${T}" y2="${T+plotH}" stroke="currentColor" stroke-width="1.2"/>`;}
 else content+=`<text x="${W/2}" y="${H/2}" text-anchor="middle" font-size="12" fill="currentColor" opacity=".65">분석 실행 후 그래프 표시</text>`;
 content+=`<text x="${L}" y="${H-8}" fill="currentColor" font-size="10">0 m</text><text x="${W-R}" y="${H-8}" text-anchor="end" fill="currentColor" font-size="10">${total.toFixed(2)} m</text>`;svg.innerHTML=content;
}
async function analyze(){if(!target||total<.02)return;selectMode(false);playing=false;updatePose();clearAnalysis('분석 시작');const token=++analysisToken;results=null;$('csv').disabled=true;$('run').disabled=true;const count=Math.min(121,Math.max(2,Math.ceil(total/.20)+1)),threshold=numeric('threshold',5,2.1,100),rows=[];const first=[null,null,null];
 model.updateMatrixWorld(true);for(let j=0;j<count;j++){if(token!==analysisToken)return;const d=j/(count-1)*total;const rates=names.map((_,i)=>rateAt(d,i));rows.push({d,rates});rates.forEach((v,i)=>{if(first[i]==null&&v>=threshold)first[i]=d;});if(j%2===0){$('analysisStatus').textContent=`분석 중 ${Math.round((j+1)/count*100)}% · ${j+1}/${count} 지점`;await new Promise(r=>setTimeout(r,0));}}
 if(token!==analysisToken)return;results={rows,first,threshold,interval:total/(count-1)};for(let i=0;i<3;i++)$('first'+i).textContent=formatM(first[i]);$('gap').textContent=first.every(v=>v!=null)?(Math.max(...first)-Math.min(...first)).toFixed(2)+' m':'비교 불가';$('analysisStatus').textContent=`분석 완료 · ${count}개 지점 / 간격 ${results.interval.toFixed(2)} m / 가시율 기준 ${threshold}%`; $('run').disabled=false;$('csv').disabled=false;$('storyBuild').disabled=false;$('storyStatus').textContent='장면 수를 선택하고 다이어그램을 생성하세요.';updateAnalysisReadout();}
$('pick').onclick=()=>selectMode(!picking);$('run').onclick=()=>analyze().catch(e=>{clearAnalysis('분석 오류: '+e.message);console.error(e);});$('threshold').onchange=()=>clearAnalysis();$('csv').onclick=()=>{if(!results)return;const lines=['distance_m,adult_visible_pct,child_visible_pct,wheelchair_visible_pct',...results.rows.map(r=>[r.d.toFixed(4),...r.rates.map(x=>x.toFixed(3))].join(','))];const url=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download='parallax-visibility.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};


// v0.5: make a print-oriented storyboard from the actual model and analysis samples.
function invalidateStory(){ $('storyBuild').disabled=true;$('storySave').disabled=true;$('storyPreview').hidden=true;$('storyStatus').textContent='가시성 분석 후 생성할 수 있습니다.'; }
$('storyCount').onchange=()=>{invalidateStory();if(results){$('storyBuild').disabled=false;$('storyStatus').textContent='장면 수 변경 · 다시 생성하세요.';}};
function createStory(){
 if(!results||!model||!total)return;
 playing=false;const savedAt=at;let exportRenderer=null;
 const canvas=$('storyCanvas'),ctx=canvas.getContext('2d');
 const N=Math.max(2,Math.min(8,Number($('storyCount').value)||6)),W=3200,M=100,gap=20,col=(W-2*M-240-(N-1)*gap)/N;
 const imageH=Math.round(col/eyes[0].camera.aspect),rowH=imageH+82,top=660,H=top+3*rowH+355;
 const rows=Array.from({length:N},(_,i)=>results.rows[Math.round(i*(results.rows.length-1)/(N-1))]);
 const ink='#202722',muted='#657168',paper='#faf9f5',rule='#d2d7cf';
 canvas.width=W;canvas.height=H;
 const text=(v,x,y,size=28,color=ink,align='left',weight='400')=>{ctx.fillStyle=color;ctx.font=`${weight} ${size}px Arial, sans-serif`;ctx.textAlign=align;ctx.textBaseline='alphabetic';ctx.fillText(String(v),x,y);};
 const line=(x1,y1,x2,y2,color=rule,width=2)=>{ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();};
 try{
  ctx.fillStyle=paper;ctx.fillRect(0,0,W,H);
  text('PARALLAX.',M,94,76,ink,'left','700');text('SPATIAL SEQUENCE / 01',W-M,90,32,muted,'right','600');
  text('One Space, Different Journeys.',M,143,30,muted);line(M,172,W-M,172);
  // Plan capture uses the same cut and route geometry; numbered markers use the actual camera projection.
  const planW=1200,planH=400,px=M,py=209;
  at=0;updatePose();pr.render(scene,planCam);
  const pc=pr.domElement,scale=Math.min(planW/pc.width,planH/pc.height),pw=pc.width*scale,ph=pc.height*scale,ox=px+(planW-pw)/2,oy=py+(planH-ph)/2;
  ctx.fillStyle='#e7e8e2';ctx.fillRect(px,py,planW,planH);ctx.drawImage(pc,ox,oy,pw,ph);
  for(let i=0;i<N;i++){const p=pose(rows[i].d).p.clone();p.y=floor()+.18;p.project(planCam);const x=ox+(p.x+1)*pw/2,y=oy+(1-p.y)*ph/2;ctx.fillStyle=ink;ctx.beginPath();ctx.arc(x,y,15,0,Math.PI*2);ctx.fill();text(String(i+1).padStart(2,'0'),x,y+6,17,'#ffffff','center','700');}
  const infoX=px+planW+100;
  text('FIRST REVEAL',infoX,252,28,muted,'left','600');
  for(let i=0;i<3;i++){const y=300+i*70;ctx.fillStyle=colors[i];ctx.fillRect(infoX,y-22,13,26);text(names[i],infoX+28,y,25,muted);text(results.first[i]==null?'Not visible':results.first[i].toFixed(2)+' m',infoX+500,y,36,ink,'right','600');}
  const all=results.first.every(v=>v!=null);text('EXPERIENCE GAP',infoX+690,252,28,muted,'left','600');text(all?(Math.max(...results.first)-Math.min(...results.first)).toFixed(2)+' m':'N/A',infoX+690,340,76,ink,'left','700');
  const modelLabel=status.textContent.replace('불러오기 완료: ','');text('PATH  '+total.toFixed(2)+' m  /  '+N+' SCENES',infoX,568,28,ink);text(('MODEL  '+modelLabel).slice(0,95),infoX,605,23,muted);
  line(M,633,W-M,633);
  exportRenderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});exportRenderer.setPixelRatio(1);
  // Match each original camera aspect so the exported image has the same field of view as the analysis.
  for(let j=0;j<N;j++){const x=M+240+j*(col+gap);text(String(j+1).padStart(2,'0'),x,top+30,29,ink,'left','700');text(rows[j].d.toFixed(2)+' m',x+col,top+30,25,muted,'right');}
  for(let i=0;i<3;i++){
   const y=top+54+i*rowH;
   ctx.fillStyle=colors[i];ctx.fillRect(M,y,10,48);text(names[i],M+22,y+23,i===2?23:28,ink,'left','700');text(height(i).toFixed(2)+' m',M+22,y+58,27,muted);
   for(let j=0;j<N;j++){
    at=rows[j].d;updatePose();const cam=eyes[i].camera;cam.updateMatrixWorld(true);
    const x=M+240+j*(col+gap),iw=Math.round(col*1.5),ih=Math.round(iw/cam.aspect);exportRenderer.setSize(iw,ih,false);exportRenderer.render(scene,cam);
    // Preserve the source aspect; letterbox if the observer panels have different proportions.
    ctx.fillStyle='#e7e8e2';ctx.fillRect(x,y,col,imageH);const f=Math.min(col/iw,imageH/ih),dw=iw*f,dh=ih*f;ctx.drawImage(exportRenderer.domElement,x+(col-dw)/2,y+(imageH-dh)/2,dw,dh);
    const rate=rows[j].rates[i];text(rate.toFixed(1)+'% visible',x,y+imageH+35,24,ink,'left','600');
    ctx.fillStyle=rule;ctx.fillRect(x,y+imageH+46,col,5);ctx.fillStyle=colors[i];ctx.fillRect(x,y+imageH+46,col*rate/100,5);
   }
  }
  const fy=top+3*rowH+65;line(M,fy,W-M,fy);text('METHOD / ANALYSIS CONDITIONS',M,fy+53,26,ink,'left','700');
  text(`48 area-weighted surface samples  |  ${results.rows.length} route samples  |  interval ${results.interval.toFixed(2)} m  |  threshold ${results.threshold}%  |  horizontal FOV ${numeric('fov',75,30,120)}°`,M,fy+100,27,muted);
  text('Visibility is the percentage of sampled target surface points inside the camera frustum and not occluded.',M,fy+145,25,muted);
  text('Geometric estimate only; not a measure of human perception or accessibility. Transparent surfaces are treated as opaque.',M,fy+184,25,muted);
  text('PARALLAX / ARCHITECTURAL EXPERIENCE LAB',W-M,H-38,21,muted,'right');
  $('storyPreview').hidden=false;$('storySave').disabled=false;$('storyStatus').textContent=`생성 완료 · ${W} × ${H} px / ${N}개 장면`;
 }catch(e){$('storyStatus').textContent='생성 오류: '+e.message;console.error(e);$('storySave').disabled=true;}
 finally{if(exportRenderer){exportRenderer.dispose();exportRenderer.forceContextLoss();}at=savedAt;updatePose();}
}
$('storyBuild').onclick=createStory;
$('storySave').onclick=()=>{if($('storySave').disabled)return;$('storyCanvas').toBlob(blob=>{if(!blob){$('storyStatus').textContent='PNG 생성에 실패했습니다.';return;}const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='parallax-spatial-sequence.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);},'image/png');};

pr.domElement.addEventListener('pointerup',e=>{if(!model||e.button!==0)return;const r=pr.domElement.getBoundingClientRect();mouse.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(mouse,planCam);const p=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-floor()),new THREE.Vector3());if(!p)return;if(p.x<bounds.min.x||p.x>bounds.max.x||p.z<bounds.min.z||p.z>bounds.max.z){$('warning').textContent='모델 외곽 범위 안에 경로를 지정하세요.';return}if(points.length&&p.distanceTo(points[points.length-1])<.02)return;playing=false;points.push(p);rebuild()});
$('file').onchange=async e=>{const f=e.target.files[0];if(f)try{await load(await f.arrayBuffer(),f.name,false)}catch(err){status.textContent=err.message}e.target.value=''};$('sample').onclick=sample;$('default').onclick=defaultPath;$('undo').onclick=()=>{playing=false;points.pop();rebuild()};$('clear').onclick=()=>{playing=false;points=[];at=0;rebuild()};$('reset').onclick=()=>{at=0;playing=false;updatePose()};$('play').onclick=()=>{if(!total)return;if(at>=total)at=0;playing=!playing;updatePose()};$('seek').oninput=e=>{playing=false;at=total*Number(e.target.value)/1000;updatePose()};$('floor').onchange=()=>{points.forEach(p=>p.y=floor());if(model)setPlan();rebuild()};$('cut').onchange=()=>{cutPlane.constant=floor()+numeric('cut',1,.2,1000);updateSection();invalidateStory();if(results)$('storyBuild').disabled=false;};for(let i=0;i<3;i++)$('h'+i).oninput=()=>{updatePose();clearAnalysis()};$('fov').oninput=()=>{resize();clearAnalysis()};
new ResizeObserver(resize).observe(planHost);eyes.forEach(v=>new ResizeObserver(resize).observe(v.host));resize();updatePose();pr.setAnimationLoop(t=>{const dt=prior?Math.min(.1,(t-prior)/1000):0;prior=t;if(playing){at=Math.min(total,at+dt*Number($('speed').value));if(at>=total)playing=false;updatePose()}if(model){pr.render(scene,planCam);for(const {renderer,camera} of eyes)renderer.render(scene,camera)}});await sample();
}catch(e){status.textContent='3D 실행 오류: '+e.message+' / 인터넷 연결 및 WebGL 지원을 확인하세요.';console.error(e)}
