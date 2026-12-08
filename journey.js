import {createGrid,rasterTriangle,findRoute} from './route-planner.js?v=125';
const $=id=>document.getElementById(id),status=$('status');
try{
const THREE=await import('three');const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
const scene=new THREE.Scene();scene.background=new THREE.Color(0xe7e8e2);
// Balanced architectural studio: one key, a restrained fill, and gentle ambient light.
const hemi=new THREE.HemisphereLight(0xffffff,0xd4d8de,.65);scene.add(hemi);
const sun=new THREE.DirectionalLight(0xffffff,.90);sun.position.set(8,15,6);scene.add(sun);
const fill=new THREE.DirectionalLight(0xffffff,.22);fill.position.set(-8,9,-6);scene.add(fill);
const ambient=new THREE.AmbientLight(0xffffff,.08);scene.add(ambient);
const studioLights=[[hemi,.65],[sun,.90],[fill,.22],[ambient,.08]];
const studioExposure={value:1};
function updateStudioLight(){const factor=Number($('studioLight').value)/100;studioExposure.value=factor;for(const [light,base] of studioLights)light.intensity=base*factor;$('studioLightValue').textContent=Math.round(factor*100)+'%';}
$('studioLight').addEventListener('input',updateStudioLight);updateStudioLight();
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
// Presentation-only materials. Keep the original GLB materials and geometry intact.
// Preserve the original face-side setting so switching appearance does not change ray intersections.
const appearanceSources=new WeakMap(),appearanceVariants=new WeakMap();
function softColor(source){
 const c=source?.color?.isColor?source.color.clone():new THREE.Color(0xb8b9b5);
 const lum=.2126*c.r+.7152*c.g+.0722*c.b;
 // Raise near-black colors gently and compress very bright colors without losing their hue.
 const neutral=new THREE.Color(0xa5a7a4);
 const neutralLum=.2126*neutral.r+.7152*neutral.g+.0722*neutral.b;
 if(lum<.14)c.lerp(neutral,Math.min(1,(.14-lum)/Math.max(.001,neutralLum-lum)));
 const max=Math.max(c.r,c.g,c.b);if(max>.62)c.multiplyScalar(.62/max);
 return c;
}
function appearanceMaterial(source,mode){
 if(!source||mode==='original')return source;
 let variants=appearanceVariants.get(source);if(!variants){variants={};appearanceVariants.set(source,variants);}
 if(variants[mode])return variants[mode];
 const clay=mode==='clay',color=clay?new THREE.Color(0xece9e2):softColor(source);
 // Architectural illustration shader: predictable shading from actual face directions,
 // independent of imported normals, metallic materials and scene light intensity.
 const mat=new THREE.MeshBasicMaterial({color,map:clay?null:(source.map||null),alphaMap:source.alphaMap||null,
   side:source.side,transparent:source.transparent,opacity:source.opacity,
   alphaTest:source.alphaTest,depthWrite:source.depthWrite,depthTest:source.depthTest,
   vertexColors:!clay&&!!source.vertexColors,toneMapped:false});
 mat.onBeforeCompile=shader=>{
   shader.uniforms.studioExposure=studioExposure;
   shader.vertexShader='varying vec3 vStudioPosition;\n'+shader.vertexShader;
   shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\n vStudioPosition = mvPosition.xyz;');
   shader.fragmentShader='varying vec3 vStudioPosition; uniform float studioExposure;\n'+shader.fragmentShader;
   shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
     vec3 nStudio=normalize(cross(dFdx(vStudioPosition),dFdy(vStudioPosition)));
     vec3 kStudio=normalize(mat3(viewMatrix)*vec3(-0.65,0.82,0.43));
     vec3 fStudio=normalize(mat3(viewMatrix)*vec3(0.75,0.28,-0.45));
     float shadeStudio=0.34+0.59*max(dot(nStudio,kStudio),0.0)+0.09*max(dot(nStudio,fStudio),0.0);
     ${clay?'':'float lStudio=dot(diffuseColor.rgb,vec3(0.2126,0.7152,0.0722)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.58),clamp((0.27-lStudio)/max(0.01,0.58-lStudio),0.0,1.0));'}
     diffuseColor.rgb=clamp(diffuseColor.rgb*shadeStudio*studioExposure,vec3(0.0),vec3(0.94));`);
 };
 mat.customProgramCacheKey=()=> 'parallax-studio-v124-'+mode;
 mat.name=(source.name||'Material')+' / '+mode;variants[mode]=mat;return mat;
}
function setAppearance(obj,mode){
 obj.traverse(o=>{if(!o.isMesh||!o.material)return;
  if(!appearanceSources.has(o))appearanceSources.set(o,o.material);
  const source=appearanceSources.get(o);
  o.material=Array.isArray(source)?source.map(m=>appearanceMaterial(m,mode)):appearanceMaterial(source,mode);
 });
}
$('appearance').onchange=()=>{if(model&&!sampleActive)setAppearance(model,$('appearance').value);};
// Display-only crease lines for the orbit viewport, kept outside the analysis model.
const studioEdges=new THREE.Group();studioEdges.layers.set(2);scene.add(studioEdges);
const edgeMaterial=new THREE.LineBasicMaterial({color:0x4b504e,transparent:true,opacity:.40,depthWrite:false});
let studioEdgeLinks=[],studioEdgeGeometries=new Map(),studioEdgeBuilt=false;
function clearStudioEdges(){studioEdges.clear();for(const g of studioEdgeGeometries.values())g.dispose();studioEdgeLinks=[];studioEdgeGeometries.clear();studioEdgeBuilt=false;}
function syncStudioEdges(){for(const [mesh,line] of studioEdgeLinks){line.matrix.copy(mesh.matrixWorld);line.matrixWorldNeedsUpdate=true;line.visible=mesh.visible;}}
function refreshStudioEdges(){
 studioEdges.visible=!!$('studioEdges').checked;
 if(!model||!studioEdges.visible)return;
 if(studioEdgeBuilt){syncStudioEdges();return;}
 const meshes=[];let triangles=0;const seen=new Set();
 model.traverse(o=>{if(!o.isMesh||o.isInstancedMesh||o.isSkinnedMesh||!o.geometry?.attributes.position)return;meshes.push(o);if(!seen.has(o.geometry)){seen.add(o.geometry);triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;}});
 // Do not stall the browser with edge generation on very large files.
 if(triangles>220000||meshes.length>1200){$('edgeStatus').textContent='대형 모델: 윤곽선 생략';return;}
 model.updateMatrixWorld(true);
 for(const mesh of meshes){let g=studioEdgeGeometries.get(mesh.geometry);if(!g){g=new THREE.EdgesGeometry(mesh.geometry,28);studioEdgeGeometries.set(mesh.geometry,g);}const line=new THREE.LineSegments(g,edgeMaterial);line.layers.set(2);line.matrixAutoUpdate=false;line.renderOrder=3;studioEdges.add(line);studioEdgeLinks.push([mesh,line]);}
 studioEdgeBuilt=true;syncStudioEdges();$('edgeStatus').textContent='';
}
$('studioEdges').onchange=refreshStudioEdges;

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
// v1.2.5: explicit endpoints and single-level, geometry-based route generation.
let routeEnds=[],routeRegion=null,areaPoints=null,autoGenerated=false;
let routeGrid=null,routeOverlay=null,floorProbe=false;
function clearRouteGrid(){routeGrid=null;if(routeOverlay){scene.remove(routeOverlay);routeOverlay.material.map.dispose();routeOverlay.material.dispose();routeOverlay.geometry.dispose();routeOverlay=null;}$('gridInfo').textContent='';}
function showRouteGrid(g){
 clearRouteGrid();routeGrid=g;
 const canvas=document.createElement('canvas');canvas.width=g.nx;canvas.height=g.nz;
 const ctx=canvas.getContext('2d'),im=ctx.createImageData(g.nx,g.nz);let blocked=0;
 for(let k=0;k<g.blocked.length;k++){const i=4*k;if(g.blocked[k]){blocked++;im.data.set([190,65,44,119],i);}else{im.data.set([75,145,113,24],i);}}
 ctx.putImageData(im,0,0);const tex=new THREE.CanvasTexture(canvas);tex.magFilter=THREE.NearestFilter;tex.minFilter=THREE.NearestFilter;tex.generateMipmaps=false;tex.colorSpace=THREE.SRGBColorSpace;
 routeOverlay=new THREE.Mesh(new THREE.PlaneGeometry(g.nx*g.step,g.nz*g.step),new THREE.MeshBasicMaterial({map:tex,transparent:true,depthTest:false,depthWrite:false,toneMapped:false,side:THREE.DoubleSide}));
 routeOverlay.rotation.x=-Math.PI/2;routeOverlay.position.set(g.minX+g.nx*g.step/2,floor()+.04,g.minZ+g.nz*g.step/2);routeOverlay.layers.set(1);routeOverlay.renderOrder=1.5;routeOverlay.visible=$('showRouteGrid').checked;scene.add(routeOverlay);
 $('gridInfo').textContent=`통행 제한 ${Math.round(100*blocked/g.blocked.length)}% / ${g.nx}×${g.nz}셀 · 붉은색은 계산상 통행 불가 (여유폭 포함).`;
}
function endpointState(g,p){const i=Math.floor((p.x-g.minX)/g.step),j=Math.floor((p.z-g.minZ)/g.step);if(i<0||j<0||i>=g.nx||j>=g.nz)return '범위 밖';return g.blocked[j*g.nx+i]?'통행 제한 셀':'통행 가능 셀';}
function probeFloor(p){
 const r=new THREE.Raycaster(new THREE.Vector3(p.x,bounds.max.y+1,p.z),new THREE.Vector3(0,-1,0),0,bounds.max.y-bounds.min.y+2);
 model.updateMatrixWorld(true);const hits=r.intersectObject(model,true);const ys=[];const nm=new THREE.Matrix3();
 for(const h of hits){if(!h.face)continue;nm.getNormalMatrix(h.object.matrixWorld);const n=h.face.normal.clone().applyMatrix3(nm).normalize();if(Math.abs(n.y)<.92)continue;const y=h.point.y;if(!ys.some(v=>Math.abs(v-y)<.005))ys.push(y);}
 ys.sort((a,b)=>Math.abs(a-floor())-Math.abs(b-floor()));const select=$('floorCandidates');select.replaceChildren();for(const y of ys.slice(0,60)){const opt=document.createElement('option');opt.value=y.toFixed(4);opt.textContent=`Y = ${y.toFixed(4)} m`;select.append(opt);}
 select.disabled=!ys.length;$('applyFloorCandidate').disabled=!ys.length;$('floorProbeStatus').textContent=ys.length?`수평면 ${ys.length}개 발견. 실제 보행면의 상면을 선택하세요 (지붕·슬래브 포함).`:'이 위치에 수평면 교차점이 없습니다. 다른 위치를 확인하거나 실제 보행면 Y를 직접 입력하세요.';
}
$('floorProbe').onclick=()=>{floorProbe=!floorProbe;$('floorProbe').textContent=floorProbe?'높이 확인 취소':'평면에서 보행면 높이 확인';$('floorProbeStatus').textContent=floorProbe?'Journey Map에서 실제 바닥이 있는 위치를 한 번 클릭하세요.':'높이 확인 취소';};
$('applyFloorCandidate').onclick=()=>{if($('floorCandidates').disabled)return;$('floor').value=$('floorCandidates').value;$('floor').dispatchEvent(new Event('change'));$('floorProbeStatus').textContent=`Y ${$('floor').value} m 적용. 평면과 동선을 다시 확인하세요.`;};
$('showRouteGrid').onchange=()=>{if(routeOverlay)routeOverlay.visible=$('showRouteGrid').checked;};
$('previewRouteGrid').onclick=()=>{if(!model)return;try{$('showRouteGrid').checked=true;showRouteGrid(makeAutoGrid());routeNote('붉은 영역을 피해서 출발점과 도착점을 지정하세요.');}catch(e){clearRouteGrid();routeNote(e.message);}};

const routeNote=t=>{$('routeStatus').textContent=t;};
function resetAuto(){clearRouteGrid();floorProbe=false;$('floorProbe').textContent='평면에서 보행면 높이 확인';$('floorCandidates').replaceChildren();$('floorCandidates').disabled=true;$('applyFloorCandidate').disabled=true;$('floorProbeStatus').textContent='';routeEnds=[];routeRegion=null;areaPoints=null;autoGenerated=false;routeNote('평면에서 출발점과 도착점을 지정하세요.');}
function clearAutoPath(){playing=false;at=0;points=[];autoGenerated=false;rebuild();}
function setAutoEndpoints(){points=routeEnds.slice(0,1).map(p=>floorPoint(p.x,p.z));at=0;playing=false;autoGenerated=false;rebuild();if(routeEnds.length===2){const p=routeEnds[1],m=planOnly(new THREE.Mesh(new THREE.SphereGeometry(Math.max(span*.009,.07),12,8),new THREE.MeshBasicMaterial({color:0x527e9b,depthTest:false})));m.position.set(p.x,floor()+.18,p.z);m.renderOrder=5;}$('play').disabled=true;$('seek').disabled=true;$('run').disabled=true;$('warning').textContent='자동 경로 생성 전의 출발점·도착점 표시입니다.';}
$('routeMode').onchange=()=>{const auto=$('routeMode').value==='shortest';$('autoControls').hidden=!auto;resetAuto();clearAutoPath();$('default').disabled=auto||!sampleActive;};
$('routeArea').onclick=()=>{clearRouteGrid();areaPoints=[];routeEnds=[];clearAutoPath();routeNote('탐색 범위의 서로 마주 보는 모서리 두 곳을 클릭하세요.');};
$('routeAreaReset').onclick=()=>{clearRouteGrid();routeRegion=null;areaPoints=null;routeEnds=[];clearAutoPath();routeNote('전체 모델 범위로 변경했습니다. 출발점과 도착점을 클릭하세요.');};
function autoClick(p){
 if(areaPoints!==null){areaPoints.push(p.clone());if(areaPoints.length===1){routeNote('반대편 모서리를 클릭하세요.');return;}const [a,b]=areaPoints;routeRegion={minX:Math.min(a.x,b.x),maxX:Math.max(a.x,b.x),minZ:Math.min(a.z,b.z),maxZ:Math.max(a.z,b.z)};areaPoints=null;routeNote('탐색 범위 설정 완료. 출발점과 도착점을 클릭하세요.');return;}
 if(routeEnds.length===2)routeEnds=[];routeEnds.push(p.clone());setAutoEndpoints();const detail=routeGrid?' ('+endpointState(routeGrid,p)+')':'';routeNote(routeEnds.length===1?'출발점 지정'+detail+'. 도착점을 클릭하세요.':'도착점 지정'+detail+'. 최단 경로 생성 버튼을 누르세요.');
}
function makeAutoGrid(region=routeRegion||{minX:bounds.min.x,maxX:bounds.max.x,minZ:bounds.min.z,maxZ:bounds.max.z},step=Number($('routeStep').value),radius=numeric('routeRadius',.30,0,2)){
 const g=createGrid(region,step,radius);
 const low=floor()+.10,high=floor()+1.8, v=[new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3()];let n=0;model.updateMatrixWorld(true);
 model.traverse(o=>{if(!o.isMesh||!o.geometry?.attributes.position)return;const box=new THREE.Box3().setFromObject(o);if(box.max.y<low||box.min.y>high||box.max.x<region.minX||box.min.x>region.maxX||box.max.z<region.minZ||box.min.z>region.maxZ)return;const geo=o.geometry,attr=geo.attributes.position,idx=geo.index,count=idx?idx.count:attr.count;for(let i=0;i+2<count;i+=3){if(++n>400000)throw Error('분석 범위 내 메시가 너무 복잡합니다. 범위를 줄이거나 단순화한 모델을 사용하세요.');for(let k=0;k<3;k++)v[k].fromBufferAttribute(attr,idx?idx.getX(i+k):i+k).applyMatrix4(o.matrixWorld);if(Math.max(...v.map(p=>p.y))<low||Math.min(...v.map(p=>p.y))>high)continue;rasterTriangle(g,v.map(p=>[p.x,p.y,p.z]),low,high);}});return g;
}
$('routeGenerate').onclick=()=>{if(!model||routeEnds.length!==2){routeNote('출발점과 도착점 두 곳을 먼저 지정하세요.');return;}playing=false;try{const grid=makeAutoGrid();showRouteGrid(grid);const a=endpointState(grid,routeEnds[0]),b=endpointState(grid,routeEnds[1]);if(a!=='통행 가능 셀'||b!=='통행 가능 셀')throw Error('출발점: '+a+' / 도착점: '+b+'. 붉은 영역을 피하세요. 넓은 바닥 전체가 붉으면 보행면 Y를 확인하세요.');const route=findRoute(grid,routeEnds[0],routeEnds[1]);points=route.map(p=>floorPoint(p.x,p.z));at=0;autoGenerated=true;rebuild();routeNote(`자동 경로 ${total.toFixed(2)}m · 격자 ${grid.step}m · 반경 ${grid.radius}m · A* 근사 최단 경로. 보행면과 경계를 직접 검토하세요.`);}catch(e){setAutoEndpoints();$('showRouteGrid').checked=true;if(routeOverlay)routeOverlay.visible=true;routeNote(e.message);}};
// v1.2.6: shared metre-grid, same-tab model identity, actual agent path exchange.
const FIELD_KEY='parallax.behavior.field.v126',PATH_KEY='parallax.behavior.route.v126';
let sentField=null;
const linkNote=t=>{$('behaviorLinkStatus').textContent=t;};
$('behaviorSend').onclick=()=>{try{
 if(!model||!autoGenerated||routeEnds.length!==2||$('routeMode').value!=='shortest')throw Error('Shortest 경로를 먼저 생성하세요.');
 if(Number($('routeStep').value)!==.5)throw Error('Behavior Lab은 0.50m 격자를 사용합니다. 격자를 바꾸고 다시 생성하세요.');
 const region=routeRegion||{minX:bounds.min.x,maxX:bounds.max.x,minZ:bounds.min.z,maxZ:bounds.max.z};
 if(Math.ceil((region.maxX-region.minX)/.5)*Math.ceil((region.maxZ-region.minZ)/.5)>14400)throw Error('실험 영역이 너무 큽니다. 탐색 범위를 줄이세요 (최대 14,400셀).');
 const g=makeAutoGrid(region,.5,numeric('routeRadius',.30,0,2));findRoute(g,routeEnds[0],routeEnds[1]);
 const cell=p=>Math.floor((p.z-g.minZ)/.5)*g.nx+Math.floor((p.x-g.minX)/.5),entry=cell(routeEnds[0]),exit=cell(routeEnds[1]);
 if(entry===exit)throw Error('서로 다른 출발·도착 셀을 지정하세요.');
 const field={version:126,id:crypto.randomUUID(),model:model.uuid,floor:floor(),region,step:.5,radius:g.radius,width:g.nx,height:g.nz,blocked:Array.from(g.blocked),entry,exit};
 // Export a transparent high-resolution drawing of the actual mesh section.
 // It shares the exact grid bounds, but never changes the collision mask.
 updateSection();
 const a=sectionLines?.geometry?.attributes?.position;
 const width=g.nx*.5,depth=g.nz*.5,scale=3072/Math.max(width,depth);
 const drawing=document.createElement('canvas');drawing.width=Math.max(1,Math.round(width*scale));drawing.height=Math.max(1,Math.round(depth*scale));
 const pen=drawing.getContext('2d');pen.strokeStyle='#35443e';pen.lineWidth=Math.max(1.5,scale*.025);pen.lineCap='round';pen.lineJoin='round';pen.beginPath();let lineCount=0;
 if(a)for(let i=0;i+1<a.count;i+=2){const x1=a.getX(i),z1=a.getZ(i),x2=a.getX(i+1),z2=a.getZ(i+1);if(Math.max(x1,x2)<g.minX||Math.min(x1,x2)>g.minX+width||Math.max(z1,z2)<g.minZ||Math.min(z1,z2)>g.minZ+depth)continue;pen.moveTo((x1-g.minX)*drawing.width/width,(z1-g.minZ)*drawing.height/depth);pen.lineTo((x2-g.minX)*drawing.width/width,(z2-g.minZ)*drawing.height/depth);lineCount++;if(lineCount%10000===0){pen.stroke();pen.beginPath();}}
 pen.stroke();
 if(!lineCount)throw Error('선택 범위에 실제 절단선이 없습니다. 바닥 높이와 평면 절단 높이를 확인하세요.');
 field.planImage=drawing.toDataURL('image/png');field.planCount=lineCount;field.planCut=numeric('cut',1,.2,1000);
 try{localStorage.setItem(FIELD_KEY,JSON.stringify(field));}catch(e){throw Error('도면 전송 저장 공간이 부족합니다. 분석 범위를 줄여 다시 전송하세요. 기존 데이터는 유지됩니다.');}
 localStorage.removeItem(PATH_KEY);sentField=field;
 linkNote(`도면 포함 전송 완료: ${g.nx*.5} × ${g.nz*.5}m / 절단선 ${lineCount.toLocaleString()}개. Behavior Lab에서 Import Design field를 다시 누르세요.`);
 }catch(e){linkNote(e.message);}};
$('behaviorReceive').onclick=()=>{try{
 const f=sentField,r=JSON.parse(localStorage.getItem(PATH_KEY)||'null');
 if(!f||!model||f.model!==model.uuid||Math.abs(f.floor-floor())>1e-6)throw Error('전송할 때 사용한 GLB와 바닥 높이를 유지해야 합니다. 분석 영역을 다시 보내세요.');
 if(!r||r.version!==126||r.fieldId!==f.id)throw Error('Behavior Lab에서 실험을 완료하고 Send representative path를 누르세요.');
 if(!Array.isArray(r.cells)||r.cells.length<2||r.cells.length>20000||r.cells[0]!==f.entry||r.cells.at(-1)!==f.exit)throw Error('대표 경로 데이터가 올바르지 않습니다.');
 const g=makeAutoGrid(f.region,.5,f.radius);if(g.nx!==f.width||g.nz!==f.height)throw Error('격자 크기가 달라졌습니다.');
 for(let i=0;i<g.blocked.length;i++)if(g.blocked[i]!==f.blocked[i])throw Error('건축 장애물이 변경되었습니다. 분석 영역을 다시 전송하고 재실험하세요.');
 for(let i=0;i<r.cells.length;i++){const k=r.cells[i],a=r.cells[i-1];if(!Number.isInteger(k)||k<0||k>=g.blocked.length||g.blocked[k])throw Error('경로가 현재 장애물과 겹칩니다.');if(i&&Math.abs(k%g.nx-a%g.nx)+Math.abs(Math.floor(k/g.nx)-Math.floor(a/g.nx))!==1)throw Error('연속되지 않은 경로입니다.');}
 // Reduce collinear cell centres without changing the simulated trajectory geometry.
 const kept=r.cells.filter((k,i,a)=>i===0||i===a.length-1||k-a[i-1]!==a[i+1]-k);
 points=kept.map(k=>floorPoint(g.xOf(k%g.nx),g.zOf(Math.floor(k/g.nx))));at=0;playing=false;autoGenerated=false;routeEnds=[];areaPoints=null;$('routeMode').value='manual';$('autoControls').hidden=true;$('default').disabled=!sampleActive;rebuild();
 linkNote(`대표 실제 모의 이동 경로: Agent #${r.agent+1} / ${r.completed}명 후보 / ${total.toFixed(2)}m / seed ${r.seed}. 이후 직접 편집하면 원래 모의 경로와 달라집니다.`);
 }catch(e){linkNote(e.message);}};
for(const id of ['routeStep','routeRadius'])$(id).onchange=()=>{clearRouteGrid();autoGenerated=false;if(routeEnds.length)setAutoEndpoints();routeNote('탐색 조건 변경. 통행 영역을 다시 확인하거나 최단 경로를 생성하세요.');};
function defaultPath(){if(!sampleActive)return;points=[[-4,0],[-1,0],[-1,3.4],[0.75,3.4],[0.75,1.8],[3.4,1.8]].map(p=>floorPoint(...p));at=0;playing=false;rebuild()}
function dispose(obj){const geoms=new Set(),mats=new Set(),textures=new Set();obj.traverse(o=>{if(!o.isMesh)return;if(o.geometry)geoms.add(o.geometry);const original=appearanceSources.get(o)||o.material;for(const m of Array.isArray(original)?original:[original]){if(!m)continue;mats.add(m);const variants=appearanceVariants.get(m);if(variants)for(const v of Object.values(variants))mats.add(v);}for(const m of Array.isArray(o.material)?o.material:[o.material])if(m)mats.add(m);});for(const g of geoms)g.dispose();for(const m of mats){for(const v of Object.values(m))if(v?.isTexture)textures.add(v);m.dispose();}for(const t of textures)t.dispose();}
async function load(buffer,name,isSample){const ticket=++seq;status.textContent='모델 읽는 중…';try{const g=await loader.parseAsync(buffer,'');if(ticket!==seq){dispose(g.scene);return}const next=g.scene;if(isSample)styleSample(next);else{ensureNormals(next);setAppearance(next,$('appearance').value);}next.updateMatrixWorld(true);const b=new THREE.Box3().setFromObject(next);if(b.isEmpty())throw Error('형상이 없는 모델입니다.');resetDesign();selectMode(false);setTarget(null);clearStudioEdges();$('edgeStatus').textContent='';if(model){scene.remove(model);dispose(model)}model=next;scene.add(model);bounds.copy(b);b.getCenter(center);const s=b.getSize(new THREE.Vector3());span=Math.max(s.x,s.y,s.z,.1);sampleActive=isSample;resetAuto();$('routeMode').value='manual';$('autoControls').hidden=true;$('appearance').disabled=isSample;$('default').disabled=!isSample;$('floor').value=isSample?0:Number(b.min.y.toFixed(3));points=[];at=0;playing=false;setPlan();rebuild();if(isSample){defaultPath();let sampleTarget=null;model.traverse(o=>{if(o.isMesh&&o.name.toLowerCase()==='target')sampleTarget=o;});setTarget(sampleTarget);}fitVolume();refreshStudioEdges();volumeDirty=true;status.textContent=`불러오기 완료: ${name} / ${s.x.toFixed(2)} × ${s.z.toFixed(2)} × ${s.y.toFixed(2)} m`;}catch(e){if(ticket===seq)status.textContent='모델 오류: '+e.message}}
async function sample(){try{const r=await fetch('./sample.glb');if(!r.ok)throw Error('sample.glb가 같은 폴더에 없습니다.');await load(await r.arrayBuffer(),'sample.glb',true)}catch(e){status.textContent=e.message}}

// v0.4: measure line-of-sight to area-distributed samples on a selected mesh.
let target=null,targetSamples=[],targetBox=null,picking=false,results=null,analysisToken=0;
const names=['ADULT','CHILD','WHEELCHAIR'],colors=['#527e9b','#d48a50','#789278'];
const sightRay=new THREE.Raycaster();
const formatM=x=>x==null?'미가시':x.toFixed(2)+' m';
function clearAnalysis(message='조건이 변경되었습니다. 다시 분석하세요.'){
 volumeDirty=true;analysisToken++;results=null;invalidateStory();$('run').disabled=!target||total<.02;$('run').title=!target?'04 / TARGET에서 분석 대상을 먼저 선택하세요.':total<.02?'이동 동선을 먼저 지정하세요.':'선택한 대상의 가시율 분석';$('csv').disabled=true;$('analysisStatus').textContent=message;
 for(let i=0;i<3;i++){$('first'+i).textContent='—';$('rate'+i).textContent='—';} $('gap').textContent='—';drawChart();invalidateComparison();refreshDNA(true);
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
 if(target){targetBox=new THREE.Box3Helper(new THREE.Box3().setFromObject(target),0xe09544);targetBox.layers.set(1);targetBox.layers.enable(2);targetBox.material.depthTest=false;targetBox.renderOrder=5;scene.add(targetBox);}
 $('targetName').textContent=target?(target.name||'선택한 메시')+' / '+targetSamples.length+' 표본점':'선택된 대상 없음';
 clearAnalysis(target?'대상이 설정되었습니다. 분석을 실행하세요.':'3D 시점에서 분석할 대상을 선택하세요.');
}
// v1.2.10: target picking from the overview and the first-person cameras.
const targetPickRay=new THREE.Raycaster();
function pickTargetSurface(event,camera,canvas){
 if(!model)return null;
 const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return null;
 const x=(event.clientX-r.left)/r.width,y=(event.clientY-r.top)/r.height;
 if(x<0||x>1||y<0||y>1)return null;
 model.updateMatrixWorld(true);camera.updateMatrixWorld(true);
 targetPickRay.setFromCamera(new THREE.Vector2(x*2-1,1-y*2),camera);
 targetPickRay.near=camera.near;targetPickRay.far=camera.far;
 const visible=h=>{if(!h.object.isMesh||!h.object.geometry?.attributes.position)return false;for(let o=h.object;o;o=o.parent)if(o.visible===false)return false;return true;};
 let hit=targetPickRay.intersectObject(model,true).find(visible);
 if(!hit){
  // Some imported GLBs use one-sided faces. Allow picking the reverse side only
  // during selection, without changing rendering or line-of-sight analysis.
  const saved=new Map();
  try{model.traverse(o=>{if(!o.isMesh)return;for(const m of Array.isArray(o.material)?o.material:[o.material]){if(m&&!saved.has(m)){saved.set(m,m.side);m.side=THREE.DoubleSide;}}});hit=targetPickRay.intersectObject(model,true).find(visible);}
  finally{for(const [m,side] of saved)m.side=side;}
 }
 return hit?.object||null;
}
function selectMode(on){
 if(on&&editPicking)editMode(false);
 picking=on;$('pick').textContent=on?'선택 취소':'3D 화면에서 대상 선택';$('pick').setAttribute('aria-pressed',String(on));
 eyes.forEach(e=>{e.host.style.cursor=on?'crosshair':'';e.renderer.domElement.style.cursor=on?'crosshair':'';});
 if(!editPicking){vr.domElement.style.cursor=on?'crosshair':'';$('volumeHint').textContent=on?'CLICK ANALYSIS TARGET':'DRAG TO ORBIT / SCROLL TO ZOOM';}
 if(on){playing=false;updatePose();$('analysisStatus').textContent='오른쪽 입체 화면 또는 아래 세 시점에서 분석할 물체를 클릭하세요.';$('targetName').textContent=target?'기존 대상 유지 중 · 새 물체를 클릭하세요.':'선택 대기 중 · 오른쪽 입체 화면에서 물체 클릭';}
 else {$('targetName').textContent=target?(target.name||'선택한 메시')+' / '+targetSamples.length+' 표본점':'선택된 대상 없음';}
}
function handleTargetPick(e,camera,canvas){
 if(!picking||!model||e.button!==0)return;
 try{const mesh=pickTargetSurface(e,camera,canvas);if(!mesh){$('analysisStatus').textContent='선택 실패: 건축물의 면을 직접 클릭하세요.';$('targetName').textContent='선택 실패 · 다른 면을 클릭하세요.';return;}
  setTarget(mesh);if(target){selectMode(false);$('analysisStatus').textContent=total>=.02?'대상이 설정되었습니다. Run analysis를 실행하세요.':'대상이 설정되었습니다. 이동 동선을 먼저 지정하세요.';}
  else {$('targetName').textContent='선택한 면에 유효한 표본이 없습니다. 다른 물체를 클릭하세요.';}
 }catch(err){$('targetName').textContent='대상 선택 오류: '+err.message;$('analysisStatus').textContent='대상 선택 오류: '+err.message;console.error(err);}
}
for(const eye of eyes)eye.renderer.domElement.addEventListener('pointerup',e=>handleTargetPick(e,eye.camera,eye.renderer.domElement));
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
 if(results){for(let i=0;i<3;i++){const pts=results.rows.map(r=>`${L+r.d/total*plotW},${T+(100-r.rates[i])/100*plotH}`).join(' ');content+=`<polyline points="${pts}" stroke="${colors[i]}" stroke-width="2" fill="none"/>`;const first=results.first[i];if(first!=null){const x=L+first/total*plotW;content+=`<line x1="${x}" x2="${x}" y1="${T}" y2="${T+plotH}" stroke="${colors[i]}" stroke-dasharray="3 4" opacity=".65"/>`;}}const x=L+at/total*plotW;content+=`<line x1="${x}" x2="${x}" y1="${T}" y2="${T+plotH}" stroke="currentColor" stroke-width="1.2"/>`;}
 else content+=`<text x="${W/2}" y="${H/2}" text-anchor="middle" font-size="12" fill="currentColor" opacity=".65">분석 실행 후 그래프 표시</text>`;
 content+=`<text x="${L}" y="${H-8}" fill="currentColor" font-size="10">0 m</text><text x="${W-R}" y="${H-8}" text-anchor="end" fill="currentColor" font-size="10">${total.toFixed(2)} m</text>`;svg.innerHTML=content;
}
async function analyze(){if(!target||total<.02)return;selectMode(false);playing=false;updatePose();clearAnalysis('분석 시작');const token=++analysisToken;results=null;$('csv').disabled=true;$('run').disabled=true;const count=Math.min(121,Math.max(2,Math.ceil(total/.20)+1)),threshold=numeric('threshold',5,2.1,100),rows=[];const first=[null,null,null];
 model.updateMatrixWorld(true);for(let j=0;j<count;j++){if(token!==analysisToken)return;const d=j/(count-1)*total;const rates=names.map((_,i)=>rateAt(d,i));rows.push({d,rates});rates.forEach((v,i)=>{if(first[i]==null&&v>=threshold)first[i]=d;});if(j%2===0){$('analysisStatus').textContent=`분석 중 ${Math.round((j+1)/count*100)}% · ${j+1}/${count} 지점`;await new Promise(r=>setTimeout(r,0));}}
 if(token!==analysisToken)return;results={rows,first,threshold,interval:total/(count-1)};for(let i=0;i<3;i++)$('first'+i).textContent=formatM(first[i]);$('gap').textContent=first.every(v=>v!=null)?(Math.max(...first)-Math.min(...first)).toFixed(2)+' m':'비교 불가';$('analysisStatus').textContent=`분석 완료 · ${count}개 지점 / 간격 ${results.interval.toFixed(2)} m / 가시율 기준 ${threshold}%`; $('run').disabled=false;$('csv').disabled=false;$('storyBuild').disabled=false;$('storyStatus').textContent='장면 수를 선택하고 다이어그램을 생성하세요.';updateAnalysisReadout();syncComparison();refreshDNA(true);}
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
  at=0;updatePose();const wasGridVisible=routeOverlay?.visible;if(routeOverlay)routeOverlay.visible=false;try{pr.render(scene,planCam);}finally{if(routeOverlay)routeOverlay.visible=wasGridVisible;}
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

pr.domElement.addEventListener('pointerup',e=>{if(!model||e.button!==0)return;const r=pr.domElement.getBoundingClientRect();mouse.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(mouse,planCam);const p=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-floor()),new THREE.Vector3());if(!p)return;if(floorProbe){floorProbe=false;$('floorProbe').textContent='평면에서 보행면 높이 확인';probeFloor(p);return;}if(p.x<bounds.min.x||p.x>bounds.max.x||p.z<bounds.min.z||p.z>bounds.max.z){$('warning').textContent='모델 외곽 범위 안에 경로를 지정하세요.';return}if($('routeMode').value==='shortest'){autoClick(p);return;}if(points.length&&p.distanceTo(points[points.length-1])<.02)return;playing=false;points.push(p);rebuild()});
$('file').onchange=async e=>{const f=e.target.files[0];if(f)try{await load(await f.arrayBuffer(),f.name,false)}catch(err){status.textContent=err.message}e.target.value=''};$('sample').onclick=sample;$('default').onclick=defaultPath;$('undo').onclick=()=>{if($('routeMode').value==='shortest'){routeEnds.pop();setAutoEndpoints();routeNote('도착점 또는 출발점을 다시 지정하세요.');return;}playing=false;points.pop();rebuild()};$('clear').onclick=()=>{routeEnds=[];areaPoints=null;autoGenerated=false;playing=false;points=[];at=0;rebuild();routeNote('출발점과 도착점을 지정하세요.');};$('reset').onclick=()=>{at=0;playing=false;updatePose()};$('play').onclick=()=>{if(!total)return;if(at>=total)at=0;playing=!playing;updatePose()};$('seek').oninput=e=>{playing=false;at=total*Number(e.target.value)/1000;updatePose()};$('floor').onchange=()=>{clearRouteGrid();autoGenerated=false;points.forEach(p=>p.y=floor());if(model)setPlan();if($('routeMode').value==='shortest'){routeEnds=[];areaPoints=null;autoGenerated=false;points=[];at=0;routeNote('바닥 높이가 변경되었습니다. 출발점과 도착점을 다시 지정하세요.');}rebuild()};$('cut').onchange=()=>{cutPlane.constant=floor()+numeric('cut',1,.2,1000);updateSection();invalidateStory();if(results)$('storyBuild').disabled=false;};for(let i=0;i<3;i++)$('h'+i).oninput=()=>{updatePose();clearAnalysis()};$('fov').oninput=()=>{resize();clearAnalysis()};
// v0.7: live visibility volumes and reversible object transforms.
const {OrbitControls}=await import('three/addons/controls/OrbitControls.js');
const volumeHost=$('volume'),vr=makeRenderer(volumeHost),vc=new THREE.PerspectiveCamera(45,1,.025,10000);vc.layers.enable(2);
const orbit=new OrbitControls(vc,vr.domElement);orbit.enableDamping=true;orbit.dampingFactor=.12;
const vg=new THREE.Group();vg.layers.set(2);scene.add(vg);
const volumeRay=new THREE.Raycaster(),pickRay=new THREE.Raycaster(),volumeColors=[0x527e9b,0xd48a50,0x789278];
let editObject=null,editPicking=false,editOutline=null,originals=new Map(),lastVolume=0,volumeDirty=true,lastVolumeKey='',editPending=false;
function resizeVolume(){const w=volumeHost.clientWidth,h=volumeHost.clientHeight;if(w&&h){vr.setSize(w,h,false);vc.aspect=w/h;vc.updateProjectionMatrix();}}
new ResizeObserver(resizeVolume).observe(volumeHost);resizeVolume();
function fitVolume(){if(!model)return;orbit.target.copy(center);vc.position.copy(center).add(new THREE.Vector3(span*.88,span*.95,span*1.08));vc.near=Math.max(.005,span/5000);vc.far=span*100+100;vc.updateProjectionMatrix();orbit.update();}
$('volFit').onclick=fitVolume;
function clearVolumes(){for(const o of [...vg.children]){vg.remove(o);o.geometry?.dispose();o.material?.dispose();}}
function drawVolume(i,q){
 const origin=new THREE.Vector3(q.p.x,floor()+height(i),q.p.z),forward=q.dir.clone().setY(0).normalize(),right=new THREE.Vector3().crossVectors(forward,new THREE.Vector3(0,1,0)),up=new THREE.Vector3(0,1,0);
 const nx=17,ny=11,range=Number($('volRange').value),th=Math.tan(numeric('fov',75,30,120)*Math.PI/360),tv=th/eyes[i].camera.aspect;
 const vertices=[origin.x,origin.y,origin.z],indices=[],edges=[];let stopped=0;
 for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
  const dir=forward.clone().addScaledVector(right,(x/(nx-1)*2-1)*th).addScaledVector(up,(y/(ny-1)*2-1)*tv).normalize();
  volumeRay.set(origin,dir);volumeRay.near=.005;volumeRay.far=range;const hit=volumeRay.intersectObject(model,true)[0];if(hit)stopped++;
  const p=origin.clone().addScaledVector(dir,hit?Math.max(.005,hit.distance-.008):range);vertices.push(p.x,p.y,p.z);
 }
 const id=(x,y)=>1+y*nx+x;
 for(let y=0;y<ny-1;y++)for(let x=0;x<nx-1;x++){const a=id(x,y),b=id(x+1,y),c=id(x+1,y+1),d=id(x,y+1);indices.push(a,b,c,a,c,d);}
 const rim=[];for(let x=0;x<nx;x++)rim.push(id(x,0));for(let y=1;y<ny;y++)rim.push(id(nx-1,y));for(let x=nx-2;x>=0;x--)rim.push(id(x,ny-1));for(let y=ny-2;y>0;y--)rim.push(id(0,y));
 for(let j=0;j<rim.length;j++){indices.push(0,rim[j],rim[(j+1)%rim.length]);edges.push(...vertices.slice(rim[j]*3,rim[j]*3+3),...vertices.slice(rim[(j+1)%rim.length]*3,rim[(j+1)%rim.length]*3+3));}
 for(const k of [id(0,0),id(nx-1,0),id(nx-1,ny-1),id(0,ny-1)])edges.push(...vertices.slice(0,3),...vertices.slice(k*3,k*3+3));
 const geom=new THREE.BufferGeometry();geom.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geom.setIndex(indices);geom.computeBoundingSphere();
 const surface=new THREE.Mesh(geom,new THREE.MeshBasicMaterial({color:volumeColors[i],transparent:true,opacity:.19,side:THREE.DoubleSide,depthWrite:false}));surface.layers.set(2);surface.renderOrder=10+i;vg.add(surface);
 const eg=new THREE.BufferGeometry();eg.setAttribute('position',new THREE.Float32BufferAttribute(edges,3));const line=new THREE.LineSegments(eg,new THREE.LineBasicMaterial({color:volumeColors[i],transparent:true,opacity:.73,depthWrite:false}));line.layers.set(2);line.renderOrder=15+i;vg.add(line);
 const dot=new THREE.Mesh(new THREE.SphereGeometry(Math.max(.04,span*.006),12,8),new THREE.MeshBasicMaterial({color:volumeColors[i]}));dot.position.copy(origin);dot.layers.set(2);vg.add(dot);
 return stopped;
}
function refreshVolume(t){if(!model)return;const q=pose(at);const key=[at.toFixed(3),floor(),height(0),height(1),height(2),numeric('fov',75),eyes[0].camera.aspect,eyes[1].camera.aspect,eyes[2].camera.aspect].join('|');if(!volumeDirty&&key===lastVolumeKey)return;if(t-lastVolume<180)return;lastVolume=t;lastVolumeKey=key;volumeDirty=false;clearVolumes();if(!q){$('volumeStatus').textContent='평면도에 이동 경로를 지정하세요.';for(let i=0;i<3;i++)$('live'+i).textContent='—';return;}
 let count=0;for(let i=0;i<3;i++){if($('vol'+i).checked){drawVolume(i,q);count++;} $('live'+i).textContent=target?rateAt(at,i).toFixed(1)+'%':'—';}
 $('volumeStatus').textContent=`${count}개 시야체 / 각 187개 광선 / 최대 ${$('volRange').value}m · 근사 시야 경계`;
}
for(const id of ['vol0','vol1','vol2','volRange'])$(id).onchange=()=>{volumeDirty=true};
function dropOutline(){if(editOutline){scene.remove(editOutline);editOutline.geometry.dispose();editOutline.material.dispose();editOutline=null;}}
function outlineEdit(){dropOutline();if(editObject){editOutline=new THREE.Box3Helper(new THREE.Box3().setFromObject(editObject),0x9b552f);editOutline.layers.set(2);editOutline.material.depthTest=false;editOutline.renderOrder=30;scene.add(editOutline);}}
function editMode(on){editPicking=on;$('editPick').setAttribute('aria-pressed',String(on));$('editPick').textContent=on?'선택 취소':'＋ 수정할 벽체 / 기둥 선택';$('volumeHint').textContent=on?'CLICK A WALL OR COLUMN':'DRAG TO ORBIT / SCROLL TO ZOOM';vr.domElement.style.cursor=on?'crosshair':'';if(on){playing=false;selectMode(false);updatePose();}}
function editSelect(obj){editObject=obj;dropOutline();const controls=['editHeight','editX','editZ','editReset'];controls.forEach(id=>$(id).disabled=!obj);if(!obj){$('editName').textContent='입체 화면에서 독립된 메시를 선택하세요.';$('editHeightText').textContent='—';return;}
 if(!originals.has(obj)){obj.updateWorldMatrix(true,false);const b=new THREE.Box3().setFromObject(obj);const h=b.max.y-b.min.y;if(h<.08){editSelect(null);$('editName').textContent='높이가 너무 낮은 요소입니다. 벽체나 기둥을 선택하세요.';return;} originals.set(obj,{local:obj.matrix.clone(),world:obj.matrixWorld.clone(),auto:obj.matrixAutoUpdate,base:b.min.y,h,x:0,z:0,current:h,changed:false});}
 const o=originals.get(obj);$('editHeight').max=Math.max(4,Math.ceil(o.h*2));$('editHeight').min=Math.min(.1,o.h);$('editHeight').value=o.current;$('editHeightText').textContent=o.current.toFixed(2)+' m';$('editX').value=o.x;$('editZ').value=o.z;$('editName').textContent=(obj.name||'Unnamed mesh')+' · 원래 높이 '+o.h.toFixed(2)+' m';outlineEdit();}
$('editPick').onclick=()=>editMode(!editPicking);
let downXY=null;vr.domElement.addEventListener('pointerdown',e=>{downXY=[e.clientX,e.clientY]});vr.domElement.addEventListener('pointerup',e=>{if(!model||!downXY||e.button!==0||Math.hypot(e.clientX-downXY[0],e.clientY-downXY[1])>5)return;if(picking){handleTargetPick(e,vc,vr.domElement);return;}if(!editPicking)return;const r=vr.domElement.getBoundingClientRect();vc.updateMatrixWorld(true);pickRay.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),vc);const hit=pickRay.intersectObject(model,true).find(h=>h.object.isMesh);if(hit){editMode(false);editSelect(hit.object);}else $('editName').textContent='벽체 또는 기둥의 표면을 클릭하세요.';});
function geometryChanged(){clearRouteGrid();if(autoGenerated)routeNote('설계 변경: 기존 동선을 유지했습니다. 동일 동선 비교 또는 최단 경로 재생성을 선택하세요.');model.updateMatrixWorld(true);syncStudioEdges();outlineEdit();updateSection();checkPath();if(target)setTarget(target);else clearAnalysis('설계가 변경되었습니다. 다시 분석하세요.');volumeDirty=true;updatePose();$('editResetAll').disabled=![...originals.values()].some(o=>o.changed);}
function applyEdit(){if(!editObject||!model)return;const o=originals.get(editObject),h=numeric('editHeight',o.h,.01,1000),x=numeric('editX',0),z=numeric('editZ',0);o.current=h;o.x=x;o.z=z;o.changed=Math.abs(h-o.h)>1e-6||Math.abs(x)>1e-6||Math.abs(z)>1e-6;const k=h/o.h,transform=new THREE.Matrix4().makeScale(1,k,1);transform.setPosition(x,o.base*(1-k),z);editObject.parent.updateWorldMatrix(true,false);const local=editObject.parent.matrixWorld.clone().invert().multiply(transform).multiply(o.world);editObject.matrixAutoUpdate=false;editObject.matrix.copy(local);editObject.matrixWorldNeedsUpdate=true;$('editHeightText').textContent=h.toFixed(2)+' m';geometryChanged();}
function scheduleEdit(){if(!editObject)return;$('editHeightText').textContent=Number($('editHeight').value).toFixed(2)+' m';if(editPending)return;editPending=true;requestAnimationFrame(()=>{editPending=false;applyEdit();});}
$('editHeight').oninput=scheduleEdit;$('editX').onchange=applyEdit;$('editZ').onchange=applyEdit;
function restore(obj,o){obj.matrix.copy(o.local);obj.matrixAutoUpdate=o.auto;if(o.auto)obj.matrix.decompose(obj.position,obj.quaternion,obj.scale);obj.matrixWorldNeedsUpdate=true;o.current=o.h;o.x=o.z=0;o.changed=false;}
$('editReset').onclick=()=>{if(editObject){restore(editObject,originals.get(editObject));editSelect(editObject);geometryChanged();}};
$('editResetAll').onclick=()=>{for(const [obj,o] of originals)restore(obj,o);if(editObject)editSelect(editObject);geometryChanged();};
function resetDesign(){resetComparison();editMode(false);editSelect(null);originals.clear();$('editResetAll').disabled=true;clearVolumes();volumeDirty=true;lastVolumeKey='';}


// v0.9: controlled before/after comparison; no blind-spot feature.
let beforeStudy=null,afterStudy=null;
const cmpMessage=$('compareStatus');
const initialCmpMessage='Run analysis를 실행하고, 비교할 이동 위치에서 Save before를 누르세요.';
function comparisonKey(){
 if(!model||!target)return '';
 target.updateWorldMatrix(true,false);
 const round=v=>Number(v.toFixed(5));
 return JSON.stringify([model.uuid,target.uuid,target.matrixWorld.elements.map(round),points.map(p=>[round(p.x),round(p.z)]),floor(),[0,1,2].map(height),numeric('fov',75,30,120),numeric('threshold',5,2.1,100),eyes.map(e=>round(e.camera.aspect))]);
}
function invalidateComparison(){
 if(afterStudy){afterStudy=null;renderComparison();}
 syncComparison();
}
function syncComparison(){
 const ready=!!(results&&target&&total>.02);
 $('saveBefore').disabled=!ready;
 const match=!!beforeStudy&&comparisonKey()===beforeStudy.key;
 $('saveAfter').disabled=!ready||!match;
 $('compareReset').disabled=!beforeStudy;
 $('compareCsv').disabled=!afterStudy;
 if(!beforeStudy){cmpMessage.textContent=initialCmpMessage;return;}
 if(!match){cmpMessage.textContent='비교 조건이 달라졌습니다. 같은 동선·눈높이·시야각·대상·화면 비율을 복원하거나 Save before로 새 기준을 저장하세요.';return;}
 if(!ready){cmpMessage.textContent='기준 설계 저장됨. Design Live로 수정한 다음 Run analysis를 다시 실행하세요.';return;}
 cmpMessage.textContent=afterStudy?'동일 조건의 비교가 저장되었습니다. Δ = After − Before.':'기준 설계 저장됨. 수정 설계 분석 후 Capture after를 누르세요.';
}
function meanRate(rows,i){
 if(rows.length<2)return rows[0]?.rates[i]??0;
 let sum=0;for(let k=1;k<rows.length;k++)sum+=(rows[k].d-rows[k-1].d)*(rows[k].rates[i]+rows[k-1].rates[i])/2;
 return sum/(rows.at(-1).d-rows[0].d||1);
}
function studyGap(first){return first.every(Number.isFinite)?Math.max(...first)-Math.min(...first):null;}
function captureStudy(reference){
 if(!results||!target||!model)throw Error('먼저 분석을 실행하세요.');
 if(editPending)throw Error('설계 수정이 완료된 뒤 다시 시도하세요.');
 const savedAt=at,outlineVisible=editOutline?.visible;
 playing=false;
 const captureAt=reference?.at??at;
 const camera=reference?.camera.clone()??vc.clone();
 // Store the exact original camera and volume settings for the after image.
 const selected=reference?.selected??[0,1,2].filter(i=>$('vol'+i).checked);
 const range=reference?.range??$('volRange').value;
 const oldRange=$('volRange').value;
 const snapshot={key:comparisonKey(),at:captureAt,camera,selected,range,rows:results.rows.map(r=>({d:r.d,rates:[...r.rates]})),first:[...results.first],threshold:results.threshold,interval:results.interval,length:total,targetName:target.name||'Selected mesh',pathWarning:$('warning').textContent};
 snapshot.means=[0,1,2].map(i=>meanRate(snapshot.rows,i));snapshot.gap=studyGap(snapshot.first);
 // Only render into the existing renderers. Read each image immediately, then restore live pose.
 try{
  at=captureAt;updatePose();clearVolumes();$('volRange').value=range;
  const q=pose(at);if(q)for(const i of selected)drawVolume(i,q);
  if(editOutline)editOutline.visible=false;
  camera.updateMatrixWorld(true);vr.render(scene,camera);snapshot.volume=vr.domElement.toDataURL('image/png');
  snapshot.eyes=eyes.map(({renderer,camera})=>{renderer.render(scene,camera);return renderer.domElement.toDataURL('image/png');});
  if(snapshot.volume==='data:,'||snapshot.eyes.includes('data:,'))throw Error('렌더링 화면을 캡처할 수 없습니다.');
 }finally{
  $('volRange').value=oldRange;if(editOutline)editOutline.visible=outlineVisible;
  at=savedAt;clearVolumes();volumeDirty=true;lastVolume=0;updatePose();
 }
 return snapshot;
}
function showStudy(study,prefix){
 const picture=$(prefix+'Picture'),views=$(prefix+'Eyes');picture.replaceChildren();views.replaceChildren();
 if(!study){const p=document.createElement('span');p.textContent=prefix==='before'?'기준 설계의 3D 시야체':'변경 설계의 3D 시야체';picture.append(p);$(prefix+'Meta').textContent=prefix==='before'?'기준 설계 저장 전':'수정 설계 분석 전';return;}
 const img=document.createElement('img');img.src=study.volume;img.alt=prefix+' 3D 시야체';picture.append(img);
 $(prefix+'Meta').textContent=`${study.at.toFixed(2)} m 지점 · 대상 ${study.targetName} · 시야 거리 ${study.range}m`+(study.pathWarning.startsWith('주의')?' · 경로 교차 주의':'');
 for(let i=0;i<3;i++){const box=document.createElement('div'),label=document.createElement('small'),im=document.createElement('img');label.textContent=names[i];label.style.color=colors[i];im.src=study.eyes[i];im.alt=prefix+' '+names[i]+' 시점';box.append(label,im);views.append(box);}
}
const signed=(x,d=2)=>x==null?'—':(Math.abs(x)<Math.pow(10,-d)/2?'':x>0?'+':'')+x.toFixed(d);
function renderComparison(){
 showStudy(beforeStudy,'before');showStudy(afterStudy,'after');
 const b=beforeStudy,a=afterStudy,body=$('compareBody');body.replaceChildren();
 for(let i=0;i<3;i++){
  const tr=document.createElement('tr'),name=document.createElement('th');name.scope='row';name.style.color=colors[i];name.textContent=names[i];tr.append(name);
  const vals=[b?formatM(b.first[i]):'—',a?formatM(a.first[i]):'—',b&&a&&b.first[i]!=null&&a.first[i]!=null?signed(a.first[i]-b.first[i]):'—',b?b.means[i].toFixed(1):'—',a?a.means[i].toFixed(1):'—',b&&a?signed(a.means[i]-b.means[i],1):'—'];
  for(const val of vals){const td=document.createElement('td');td.textContent=val;tr.append(td);}body.append(tr);
 }
 $('compareGap').textContent=b&&a?`${formatM(b.gap)} → ${formatM(a.gap)}`:b?formatM(b.gap):'—';
 if(b&&a&&(b.gap==null||a.gap==null))$('compareGap').textContent='비교 불가';
 $('compareGapDelta').textContent=b&&a&&b.gap!=null&&a.gap!=null?`Δ ${signed(a.gap-b.gap)} m`:'세 이용자 모두 최초 가시 지점이 있어야 비교할 수 있습니다.';
 const L=42,R=16,T=12,B=27,W=720,H=180,plotW=W-L-R,plotH=H-T-B;
 let html='';for(const n of [0,25,50,75,100]){const y=T+(100-n)/100*plotH;html+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" stroke="#d5d3ca"/><text x="${L-7}" y="${y+4}" text-anchor="end" font-size="10" fill="currentColor">${n}%</text>`;}
 for(const [study,dashed] of [[b,true],[a,false]])if(study)for(let i=0;i<3;i++){const pts=study.rows.map(r=>`${L+r.d/study.length*plotW},${T+(100-r.rates[i])/100*plotH}`).join(' ');html+=`<polyline points="${pts}" stroke="${colors[i]}" stroke-width="2" fill="none" ${dashed?'stroke-dasharray="5 4" opacity=".7"':''}/>`;}
 if(!b)html+=`<text x="360" y="90" text-anchor="middle" font-size="12" fill="currentColor">Save before to begin</text>`;
 html+=`<text x="${L}" y="${H-7}" font-size="10" fill="currentColor">0 m</text><text x="${W-R}" y="${H-7}" text-anchor="end" font-size="10" fill="currentColor">${b?b.length.toFixed(2):'—'} m</text>`;$('compareChart').innerHTML=html;
}
function resetComparison(){beforeStudy=null;afterStudy=null;renderComparison();syncComparison();}
$('saveBefore').onclick=()=>{try{if(beforeStudy&&!confirm('기존 기준 설계를 새 기준으로 바꿀까요?'))return;const study=captureStudy(null);beforeStudy=study;afterStudy=null;renderComparison();syncComparison();}catch(e){cmpMessage.textContent='저장 오류: '+e.message;console.error(e);}};
$('saveAfter').onclick=()=>{try{if(!beforeStudy||comparisonKey()!==beforeStudy.key)throw Error('동일한 분석 조건을 복원하세요.');afterStudy=captureStudy(beforeStudy);renderComparison();syncComparison();}catch(e){cmpMessage.textContent='비교 오류: '+e.message;console.error(e);}};
$('compareReset').onclick=resetComparison;
$('compareCsv').onclick=()=>{if(!beforeStudy||!afterStudy)return;const b=beforeStudy,a=afterStudy;const lines=['distance_m,adult_before_pct,adult_after_pct,child_before_pct,child_after_pct,wheelchair_before_pct,wheelchair_after_pct',...b.rows.map((r,k)=>[r.d.toFixed(4),...r.rates.flatMap((v,i)=>[v.toFixed(3),a.rows[k].rates[i].toFixed(3)])].join(','))];const url=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/csv'}));const link=document.createElement('a');link.href=url;link.download='parallax-before-after.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
renderComparison();syncComparison();

// v1.0: spatial DNA, a 3D projection of measured target visibility.
const dnaCanvas=$('dnaCanvas');
let dnaYaw=-24,dnaPitch=28,dnaKey='',dnaDrag=null;
function dnaRender(canvas=dnaCanvas,scale=1){
 const W=1440,H=650,c=canvas.getContext('2d');canvas.width=W*scale;canvas.height=H*scale;c.scale(scale,scale);
 const ink='#26312e',muted='#626c64',paper='#f9f8f4';c.fillStyle=paper;c.fillRect(0,0,W,H);
 const text=(s,x,y,size=17,color=ink,align='left',font='400')=>{c.fillStyle=color;c.font=`${font} ${size}px Arial, sans-serif`;c.textAlign=align;c.textBaseline='alphabetic';c.fillText(s,x,y);};
 const line=(a,b,color='#d7d8d0',width=1,dash=[])=>{c.beginPath();c.moveTo(...a);c.lineTo(...b);c.strokeStyle=color;c.lineWidth=width;c.setLineDash(dash);c.stroke();c.setLineDash([]);};
 text('PARALLAX / SPATIAL DNA',42,45,19,ink,'left','700');text('TARGET VISIBILITY / DISTANCE PROFILE',1398,45,15,muted,'right');
 if(!results){text('Run analysis to generate the spatial profile.',W/2,H/2,25,muted,'center');return;}
 const active=[0,1,2].filter(i=>$('dna'+i).checked),rows=results.rows;
 const yaw=dnaYaw*Math.PI/180,pitch=dnaPitch*Math.PI/180,cs=Math.cos(yaw),sn=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
 // x = normalized distance; y = visibility percentage; z = categorical observer lane.
 const xyz=(x,y,z)=>{const X=(x-.5)*960,Z=(z-1)*120,Y=y*260;const xx=X*cs-Z*sn,zz=X*sn+Z*cs;return [xx,-Y*cp+zz*sp,zz*cp+Y*sp];};
 const bounds3=[];for(const x of [0,1])for(const y of [0,1])for(const z of [-.42,2.42])bounds3.push(xyz(x,y,z));
 const minX=Math.min(...bounds3.map(p=>p[0])),maxX=Math.max(...bounds3.map(p=>p[0])),minY=Math.min(...bounds3.map(p=>p[1])),maxY=Math.max(...bounds3.map(p=>p[1]));
 const k=Math.min(1080/(maxX-minX),400/(maxY-minY));
 const P=(x,y,z)=>{const a=xyz(x,y,z);return [720+(a[0]-(minX+maxX)/2)*k,315+(a[1]-(minY+maxY)/2)*k,a[2]];};
 const seg=(a,b,col,w=1,d=[])=>line(P(...a).slice(0,2),P(...b).slice(0,2),col,w,d);
 const poly=(pts,fill,stroke,width=1)=>{c.beginPath();pts.forEach((p,j)=>{const [x,y]=P(...p);if(j)c.lineTo(x,y);else c.moveTo(x,y);});c.closePath();c.fillStyle=fill;c.fill();if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke();}};
 const label=(s,p,size=15,col=muted,align='center',dy=0)=>{const a=P(...p);text(s,a[0],a[1]+dy,size,col,align);};
 poly([[0,0,-.42],[1,0,-.42],[1,0,2.42],[0,0,2.42]],'#eeeee8','#d5d7cf');
 for(let j=0;j<=5;j++){const t=j/5;seg([t,0,-.42],[t,0,2.42],'#c8ccc3');label((t*total).toFixed(1)+' m',[t,0,2.57],15,muted,'center',18);}
 for(let i=0;i<3;i++){seg([0,0,i],[1,0,i],'#b8beb4');label(names[i],[0,0,i],14,colors[i],'right',-7);}
 for(const v of [0,.25,.5,.75,1]){seg([0,v,-.42],[1,v,-.42],'#d2d5cd',1,[4,5]);label(Math.round(v*100)+'%',[0,v,-.52],15,muted,'right');}
 seg([0,0,-.42],[0,1,-.42],ink,1.3);
 // Sort each quadrilateral by depth; farther faces are painted first.
 const faces=[];for(const i of active){for(let j=1;j<rows.length;j++){const a=rows[j-1],b=rows[j],x=a.d/total,u=b.d/total,y=a.rates[i]/100,v=b.rates[i]/100;const z=i+.11;
  const pts=[[x,0,z],[u,0,z],[u,v,z],[x,y,z]];faces.push({pts,col:colors[i]+'55',depth:pts.reduce((s,p)=>s+P(...p)[2],0)/4});
  const cap=[[x,y,i-.11],[u,v,i-.11],[u,v,i+.11],[x,y,i+.11]];faces.push({pts:cap,col:colors[i]+'99',depth:cap.reduce((s,p)=>s+P(...p)[2],0)/4});
 }}faces.sort((a,b)=>a.depth-b.depth);for(const f of faces)poly(f.pts,f.col,null);
 for(const i of active){for(let j=1;j<rows.length;j++){const a=rows[j-1],b=rows[j];seg([a.d/total,a.rates[i]/100,i],[b.d/total,b.rates[i]/100,i],colors[i],2.2);}
  if(results.first[i]!=null){const j=rows.findIndex(r=>r.d===results.first[i]);if(j>=0){const x=rows[j].d/total,y=rows[j].rates[i]/100;seg([x,0,i],[x,y,i],colors[i],1.5,[4,3]);const p=P(x,y,i);c.beginPath();c.arc(p[0],p[1],5,0,Math.PI*2);c.fillStyle=paper;c.fill();c.strokeStyle=colors[i];c.lineWidth=2;c.stroke();}}
 }
 const t=Math.max(0,Math.min(1,at/total)),index=Math.round(t*(rows.length-1)),r=rows[index];
 seg([t,0,-.42],[t,0,2.42],ink,2,[5,4]);for(const i of active){const p=P(r.d/total,r.rates[i]/100,i);c.beginPath();c.arc(p[0],p[1],6,0,Math.PI*2);c.fillStyle=colors[i];c.fill();c.strokeStyle=paper;c.lineWidth=2;c.stroke();}
 line([42,553],[1398,553]);text('DISTANCE  '+at.toFixed(2)+' / '+total.toFixed(2)+' m',42,580,18,ink,'left','700');
 for(let i=0;i<3;i++){const x=485+i*295;c.fillStyle=colors[i];c.fillRect(x,568,10,10);text(names[i]+'  '+r.rates[i].toFixed(1)+'%',x+18,579,17,colors[i],'left','700');}
 text('Height = target surface sample visibility (%)  /  Lane = observer (categorical)  /  Dot = first reveal',42,611,15,muted);
 text(`Sampling: ${rows.length} path positions · ${results.interval.toFixed(2)} m spacing · threshold ${results.threshold}% · 48 target samples`,42,633,14,muted);
}
function refreshDNA(force=false){const key=[!!results,results?at.toFixed(2):0,dnaYaw,dnaPitch,...[0,1,2].map(i=>$('dna'+i).checked)].join('|');if(!force&&key===dnaKey)return;dnaKey=key;dnaRender();$('dnaSave').disabled=!results;$('dnaSeek').disabled=!results;$('dnaSeek').value=total?Math.round(at/total*1000):0;$('dnaStatus').textContent=results?`${results.rows.length} samples / ${total.toFixed(2)} m · ${target?.name||'Selected mesh'}`:'Run analysis를 실행하면 실측 기하 계산 결과를 표시합니다.';}
for(let i=0;i<3;i++)$('dna'+i).onchange=()=>refreshDNA(true);
function dnaAngles(){ $('dnaYaw').value=dnaYaw;$('dnaPitch').value=dnaPitch;refreshDNA(true); }
$('dnaYaw').oninput=e=>{dnaYaw=+e.target.value;refreshDNA(true);};$('dnaPitch').oninput=e=>{dnaPitch=+e.target.value;refreshDNA(true);};
$('dnaReset').onclick=()=>{dnaYaw=-24;dnaPitch=28;dnaAngles();};$('dnaFlat').onclick=()=>{dnaYaw=0;dnaPitch=0;dnaAngles();};
dnaCanvas.addEventListener('pointerdown',e=>{if(!results||e.button!==0)return;dnaDrag=[e.clientX,e.clientY,dnaYaw,dnaPitch];dnaCanvas.setPointerCapture(e.pointerId);});
dnaCanvas.addEventListener('pointermove',e=>{if(!dnaDrag)return;dnaYaw=Math.round(Math.max(-55,Math.min(55,dnaDrag[2]+(e.clientX-dnaDrag[0])*.25)));dnaPitch=Math.round(Math.max(0,Math.min(65,dnaDrag[3]+(e.clientY-dnaDrag[1])*.25)));dnaAngles();});
for(const evt of ['pointerup','pointercancel','lostpointercapture'])dnaCanvas.addEventListener(evt,()=>dnaDrag=null);
$('dnaSeek').oninput=e=>{if(!results)return;playing=false;at=total*Number(e.target.value)/1000;updatePose();refreshDNA(true);};
$('dnaSave').onclick=()=>{if(!results)return;const canvas=document.createElement('canvas');dnaRender(canvas,2);canvas.toBlob(blob=>{if(!blob)return;const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='parallax-spatial-dna.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);},'image/png');};
refreshDNA(true);

new ResizeObserver(resize).observe(planHost);eyes.forEach(v=>new ResizeObserver(resize).observe(v.host));resize();updatePose();pr.setAnimationLoop(t=>{const dt=prior?Math.min(.1,(t-prior)/1000):0;prior=t;if(playing){at=Math.min(total,at+dt*Number($('speed').value));if(at>=total)playing=false;updatePose()}if(model){refreshVolume(t);refreshDNA();orbit.update();vr.render(scene,vc);pr.render(scene,planCam);for(const {renderer,camera} of eyes)renderer.render(scene,camera)}});await sample();
}catch(e){status.textContent='3D 실행 오류: '+e.message+' / 인터넷 연결 및 WebGL 지원을 확인하세요.';console.error(e)}
