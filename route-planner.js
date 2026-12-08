// Conservative single-level grid route planner. All coordinates in metres.
export function createGrid(bounds, step, radius){
 const {minX,maxX,minZ,maxZ}=bounds, nx=Math.ceil((maxX-minX)/step),nz=Math.ceil((maxZ-minZ)/step);
 if(nx<1||nz<1||nx*nz>180000)throw Error('격자가 너무 큽니다. 격자 간격을 늘리세요.');
 const blocked=new Uint8Array(nx*nz),pad=radius+step*Math.SQRT1_2;
 const xOf=i=>minX+(i+.5)*step,zOf=j=>minZ+(j+.5)*step;
 for(let j=0;j<nz;j++)for(let i=0;i<nx;i++)if(xOf(i)-pad<minX||xOf(i)+pad>maxX||zOf(j)-pad<minZ||zOf(j)+pad>maxZ)blocked[j*nx+i]=1;
 return {minX,minZ,maxX,maxZ,step,radius,nx,nz,blocked,pad,xOf,zOf,work:0};
}
function clip(poly,y,above){const out=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],inA=above?a[1]>=y:a[1]<=y,inB=above?b[1]>=y:b[1]<=y;if(inA)out.push(a);if(inA!==inB){const t=(y-a[1])/(b[1]-a[1]);out.push([a[0]+t*(b[0]-a[0]),y,a[2]+t*(b[2]-a[2])]);}}return out;}
function segDist2(x,z,a,b){const dx=b[0]-a[0],dz=b[2]-a[2],q=dx*dx+dz*dz,t=q?Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[2])*dz)/q)):0;return (x-a[0]-t*dx)**2+(z-a[2]-t*dz)**2;}
export function rasterTriangle(g,triangle,low,high){
 const p=clip(clip(triangle,low,true),high,false);if(p.length<2)return;
 const xs=p.map(a=>a[0]),zs=p.map(a=>a[2]),r=g.pad,s=g.step;
 const i0=Math.max(0,Math.floor((Math.min(...xs)-r-g.minX)/s)),i1=Math.min(g.nx-1,Math.floor((Math.max(...xs)+r-g.minX)/s));
 const j0=Math.max(0,Math.floor((Math.min(...zs)-r-g.minZ)/s)),j1=Math.min(g.nz-1,Math.floor((Math.max(...zs)+r-g.minZ)/s));
 if(i1<i0||j1<j0)return;g.work+=(i1-i0+1)*(j1-j0+1);if(g.work>12000000)throw Error('형상이 너무 복잡합니다. 격자 간격을 늘리거나 분석 범위를 줄이세요.');
 for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){const k=j*g.nx+i;if(g.blocked[k])continue;const x=g.xOf(i),z=g.zOf(j);let inside=false,d=Infinity;for(let a=0,b=p.length-1;a<p.length;b=a++){const u=p[a],v=p[b];if((u[2]>z)!==(v[2]>z)&&x<(v[0]-u[0])*(z-u[2])/(v[2]-u[2])+u[0])inside=!inside;d=Math.min(d,segDist2(x,z,u,v));}if(inside||d<=r*r)g.blocked[k]=1;}
}
class Heap{constructor(){this.a=[];}push(item){const a=this.a;let i=a.length;a.push(item);while(i){const p=(i-1)>>1;if(a[p][0]<=item[0])break;a[i]=a[p];i=p;}a[i]=item;}pop(){const a=this.a,head=a[0],last=a.pop();if(a.length){let i=0;while(i*2+1<a.length){let j=i*2+1;if(j+1<a.length&&a[j+1][0]<a[j][0])j++;if(a[j][0]>=last[0])break;a[i]=a[j];i=j;}a[i]=last;}return head;}}
export function findRoute(g,start,end){
 const {nx,nz,blocked,step}=g, N=nx*nz;
 const index=p=>{const x=Math.floor((p.x-g.minX)/step),z=Math.floor((p.z-g.minZ)/step);return x>=0&&z>=0&&x<nx&&z<nz?z*nx+x:-1;};
 const a=index(start),b=index(end);if(a<0||b<0||blocked[a]||blocked[b])throw Error('출발점 또는 도착점이 장애물·경계 여유폭과 겹칩니다. 위치를 다시 지정하세요.');
 if(a===b)return [start,end];
 const score=new Float64Array(N);score.fill(Infinity);score[a]=0;const prev=new Int32Array(N);prev.fill(-1);const closed=new Uint8Array(N),heap=new Heap();
 const hx=b%nx,hz=Math.floor(b/nx),heur=k=>{const x=Math.abs(k%nx-hx),z=Math.abs(Math.floor(k/nx)-hz);return Math.max(x,z)+(Math.SQRT2-1)*Math.min(x,z);};heap.push([heur(a),a]);
 while(heap.a.length){const [,k]=heap.pop();if(closed[k])continue;if(k===b)break;closed[k]=1;const x=k%nx,z=Math.floor(k/nx);for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){if(!dx&&!dz)continue;const i=x+dx,j=z+dz;if(i<0||i>=nx||j<0||j>=nz)continue;const n=j*nx+i;if(blocked[n]||closed[n])continue;if(dx&&dz&&(blocked[z*nx+i]||blocked[j*nx+x]))continue;const cost=score[k]+(dx&&dz?Math.SQRT2:1);if(cost<score[n]){score[n]=cost;prev[n]=k;heap.push([cost+heur(n),n]);}}}
 if(prev[b]<0)throw Error('현재 조건에서는 연결 가능한 경로가 없습니다. 바닥 높이, 장애물, 여유폭 및 범위를 확인하세요.');
 const path=[];for(let k=b;k!==-1;k=prev[k])path.push(k);path.reverse();const kept=[path[0]];for(let i=1;i<path.length-1;i++){if(path[i]-path[i-1]!==path[i+1]-path[i])kept.push(path[i]);}kept.push(path.at(-1));
 const pts=[start,...kept.map(k=>({x:g.xOf(k%nx),z:g.zOf(Math.floor(k/nx))})),end];return pts.filter((p,i)=>!i||Math.hypot(p.x-pts[i-1].x,p.z-pts[i-1].z)>1e-7);
}
