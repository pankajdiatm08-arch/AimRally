/**
 * Small first-party QR encoder for public share links.
 *
 * Scope is intentionally narrow: byte mode, error-correction level L,
 * versions 1–8. That comfortably covers normal MentorPool canonical/referral
 * URLs while avoiding a runtime QR SaaS or a new npm dependency. The output
 * is a standards-shaped boolean matrix and an SVG renderer.
 */

type QrSpec = { version:number; blocks:number; totalPerBlock:number; dataPerBlock:number; align:number[] };
const SPECS: QrSpec[] = [
  {version:1,blocks:1,totalPerBlock:26,dataPerBlock:19,align:[]},
  {version:2,blocks:1,totalPerBlock:44,dataPerBlock:34,align:[6,18]},
  {version:3,blocks:1,totalPerBlock:70,dataPerBlock:55,align:[6,22]},
  {version:4,blocks:1,totalPerBlock:100,dataPerBlock:80,align:[6,26]},
  {version:5,blocks:1,totalPerBlock:134,dataPerBlock:108,align:[6,30]},
  {version:6,blocks:2,totalPerBlock:86,dataPerBlock:68,align:[6,34]},
  {version:7,blocks:2,totalPerBlock:98,dataPerBlock:78,align:[6,22,38]},
  {version:8,blocks:2,totalPerBlock:121,dataPerBlock:97,align:[6,24,42]},
];

const GF_EXP = new Uint16Array(512);
const GF_LOG = new Int16Array(256);
(() => {
  let x=1;
  for(let i=0;i<255;i++){GF_EXP[i]=x;GF_LOG[x]=i;x<<=1;if(x&0x100)x^=0x11d;}
  for(let i=255;i<512;i++)GF_EXP[i]=GF_EXP[i-255]!;
})();

function gfMul(a:number,b:number):number { if(!a||!b)return 0; return GF_EXP[GF_LOG[a]!+GF_LOG[b]!]!; }
function polyMul(a:number[],b:number[]):number[]{const out=Array(a.length+b.length-1).fill(0);for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)out[i+j]^=gfMul(a[i]!,b[j]!);return out;}
function rsGenerator(degree:number):number[]{let g=[1];for(let i=0;i<degree;i++)g=polyMul(g,[1,GF_EXP[i]!]);return g;}
function rsEncode(data:number[],eccCount:number):number[]{const gen=rsGenerator(eccCount);const work=[...data,...Array(eccCount).fill(0)];for(let i=0;i<data.length;i++){const f=work[i];if(!f)continue;for(let j=0;j<gen.length;j++)work[i+j]^=gfMul(gen[j]!,f);}return work.slice(data.length);}

class Bits {
  values:number[]=[];
  push(value:number,length:number){for(let i=length-1;i>=0;i--)this.values.push((value>>>i)&1);}
  bytes():number[]{const out:number[]=[];for(let i=0;i<this.values.length;i+=8){let b=0;for(let j=0;j<8;j++)b=(b<<1)|(this.values[i+j]??0);out.push(b);}return out;}
}

function selectSpec(byteLength:number):QrSpec {
  for(const spec of SPECS){const capacity=spec.blocks*spec.dataPerBlock*8;const required=4+8+byteLength*8;if(required<=capacity)return spec;}
  throw new Error("QR_DATA_TOO_LONG");
}
function makeCodewords(text:string,spec:QrSpec):number[]{
  const bytes=Array.from(new TextEncoder().encode(text));const bits=new Bits();bits.push(0b0100,4);bits.push(bytes.length,8);for(const b of bytes)bits.push(b,8);
  const dataBytes=spec.blocks*spec.dataPerBlock;const cap=dataBytes*8;for(let i=0;i<Math.min(4,cap-bits.values.length);i++)bits.values.push(0);while(bits.values.length%8)bits.values.push(0);
  const raw=bits.bytes();let pad=0;while(raw.length<dataBytes){raw.push(pad++%2===0?0xec:0x11);}const blocks:number[][]=[];const ecc:number[][]=[];const eccCount=spec.totalPerBlock-spec.dataPerBlock;
  for(let b=0;b<spec.blocks;b++){const chunk=raw.slice(b*spec.dataPerBlock,(b+1)*spec.dataPerBlock);blocks.push(chunk);ecc.push(rsEncode(chunk,eccCount));}
  const out:number[]=[];for(let i=0;i<spec.dataPerBlock;i++)for(const block of blocks)out.push(block[i]!);for(let i=0;i<eccCount;i++)for(const block of ecc)out.push(block[i]!);return out;
}
function bchDigit(n:number):number { let d=0; while(n!==0){d++;n>>>=1;}return d; }
function bchTypeInfo(data:number):number { let d=data<<10;const g=0x537;while(bchDigit(d)-bchDigit(g)>=0)d^=g<<(bchDigit(d)-bchDigit(g));return ((data<<10)|d)^0x5412; }
function bchTypeNumber(data:number):number { let d=data<<12;const g=0x1f25;while(bchDigit(d)-bchDigit(g)>=0)d^=g<<(bchDigit(d)-bchDigit(g));return (data<<12)|d; }

function probe(mod:(boolean|null)[][],row:number,col:number){const n=mod.length;for(let r=-1;r<=7;r++)for(let c=-1;c<=7;c++){if(row+r<0||n<=row+r||col+c<0||n<=col+c)continue;mod[row+r]![col+c]=(0<=r&&r<=6&&(c===0||c===6))||(0<=c&&c<=6&&(r===0||r===6))||(2<=r&&r<=4&&2<=c&&c<=4);}}
function alignment(mod:(boolean|null)[][],positions:number[]){for(const row of positions)for(const col of positions){if(mod[row]![col]!==null)continue;for(let r=-2;r<=2;r++)for(let c=-2;c<=2;c++)mod[row+r]![col+c]=Math.max(Math.abs(r),Math.abs(c))!==1;}}
function timing(mod:(boolean|null)[][]){const n=mod.length;for(let i=8;i<n-8;i++){if(mod[i]![6]===null)mod[i]![6]=i%2===0;if(mod[6]![i]===null)mod[6]![i]=i%2===0;}}
function typeInfo(mod:(boolean|null)[][],mask:number){const n=mod.length;const bits=bchTypeInfo((1<<3)|mask);for(let i=0;i<15;i++){const dark=((bits>>>i)&1)===1;if(i<6)mod[i]![8]=dark;else if(i<8)mod[i+1]![8]=dark;else mod[n-15+i]![8]=dark;if(i<8)mod[8]![n-i-1]=dark;else if(i<9)mod[8]![15-i]=dark;else mod[8]![15-i-1]=dark;}mod[n-8]![8]=true;}
function typeNumber(mod:(boolean|null)[][],version:number){if(version<7)return;const n=mod.length;const bits=bchTypeNumber(version);for(let i=0;i<18;i++){const dark=((bits>>>i)&1)===1;mod[Math.floor(i/3)]![i%3+n-11]=dark;mod[i%3+n-11]![Math.floor(i/3)]=dark;}}
function mask0(row:number,col:number){return (row+col)%2===0;}
function mapData(mod:(boolean|null)[][],codewords:number[]){const n=mod.length;let inc=-1,row=n-1,byteIndex=0,bitIndex=7;for(let col=n-1;col>0;col-=2){if(col===6)col--;for(;;){for(let c=0;c<2;c++){const cc=col-c;if(mod[row]![cc]!==null)continue;let dark=false;if(byteIndex<codewords.length)dark=((codewords[byteIndex]!>>>bitIndex)&1)===1;if(mask0(row,cc))dark=!dark;mod[row]![cc]=dark;bitIndex--;if(bitIndex<0){byteIndex++;bitIndex=7;}}row+=inc;if(row<0||n<=row){row-=inc;inc=-inc;break;}}}}

export function qrMatrix(text:string):boolean[][] {
  const byteLength=new TextEncoder().encode(text).length;const spec=selectSpec(byteLength);const n=17+4*spec.version;const mod:(boolean|null)[][]=Array.from({length:n},()=>Array<boolean|null>(n).fill(null));
  probe(mod,0,0);probe(mod,n-7,0);probe(mod,0,n-7);alignment(mod,spec.align);timing(mod);typeNumber(mod,spec.version);typeInfo(mod,0);mapData(mod,makeCodewords(text,spec));return mod.map(row=>row.map(Boolean));
}
export function qrSvg(text:string,scale=7,quiet=4):string {
  const m=qrMatrix(text),n=m.length,total=n+quiet*2;let path="";for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(m[y]![x])path+=`M${x+quiet} ${y+quiet}h1v1h-1z`;
  const px=total*scale;return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${total} ${total}" role="img" aria-label="QR code"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#000" shape-rendering="crispEdges"/></svg>`;
}
