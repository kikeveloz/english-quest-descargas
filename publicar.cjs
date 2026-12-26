"use strict";
// The handoff contains short-lived links to five tested release assets only.
// Keep them out of logs and verify every byte before opening the draft.
const {createDecipheriv,createHash}=require('node:crypto');
const fs=require('node:fs');
const {pipeline}=require('node:stream/promises');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const decode=text=>Buffer.from(text,'base64');
const gh=(...args)=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','inherit']}).trim();
async function publish(){
  const {iv,auth,data}=JSON.parse(fs.readFileSync('entrega.json'));
  const decrypt=createDecipheriv('aes-256-gcm',decode(process.env.TRANSFER_KEY),decode(iv));
  decrypt.setAuthTag(decode(auth));
  const {version,files}=JSON.parse(Buffer.concat([decrypt.update(decode(data)),decrypt.final()]));
  assert.match(version,/^\d+\.\d+\.\d+$/);
  const tag='v'+version;
  const names=['game.bin','game.json',...['Linux.deb','Windows.zip','Web.zip'].map(s=>'English-Quest-'+version+'-'+s)];
  assert.deepEqual(files.map(f=>f.name).sort(),names.slice().sort());
  const prior=JSON.parse(gh('release','list','--limit','1','--exclude-drafts','--json','tagName'))[0];
  if(prior && prior.tagName.localeCompare(tag,'en',{numeric:true})>=0){
    console.log('La versión ya está publicada o hay otra posterior.');
    return;
  }
  for(const file of files){
    const url=new URL(file.url);
    if(url.origin!=='https://release-assets.githubusercontent.com')throw Error('Origen de descarga incorrecto');
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(300000)});
    if(!response.ok)throw Error('Error de descarga '+response.status);
    const hash=createHash('sha256');
    await pipeline(response.body,async function*(chunks){
      for await(const chunk of chunks){hash.update(chunk);yield chunk}
    },fs.createWriteStream(file.name,{flags:'wx'}));
    assert.equal(fs.statSync(file.name).size,file.size);
    assert.equal('sha256:'+hash.digest('hex'),file.digest);
    console.log('Verificado',file.name);
  }
  const game=JSON.parse(fs.readFileSync('game.json'));
  assert.equal(game.version,version);
  const drafts=JSON.parse(gh('release','list','--limit','30','--json','tagName,isDraft'));
  if(drafts.some(d=>d.tagName===tag && d.isDraft))gh('release','delete',tag,'--yes');
  const notes='Descarga el archivo de tu equipo. Si vienes de la 1.6.5 o anterior, instala esta versión una vez para activar las actualizaciones sin cuenta.\n\n'+
    names.slice(2).map(name=>'- ['+name+'](https://github.com/'+process.env.GITHUB_REPOSITORY+'/releases/download/'+tag+'/'+name+')').join('\n')+
    '\n\n[Cómo instalar y conservar las partidas](https://github.com/'+process.env.GITHUB_REPOSITORY+'#readme)';
  gh('release','create',tag,'--draft','--target',process.env.GITHUB_SHA,'--title','English Quest '+version,'--notes',notes,...names);
  const uploaded=JSON.parse(gh('release','view',tag,'--json','assets')).assets;
  for(const file of files)assert.equal(uploaded.find(a=>a.name===file.name)?.size,file.size);
  gh('release','edit',tag,'--draft=false','--latest');
  console.log('Publicada',tag);
}
publish().catch(error=>{console.error('No se pudo publicar.',error.code||error.name);process.exitCode=1});
