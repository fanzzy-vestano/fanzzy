import {readFileSync,existsSync,statSync,realpathSync,createReadStream} from 'node:fs';
import {resolve,relative,join,isAbsolute,extname} from 'node:path';
import {createServer,request as httpRequest} from 'node:http';
import {auditContentSecurityPolicy} from './isolated-audit-plugin.mjs';

export function localCompiledDirectory(root) {
  let preference;
  try {preference=JSON.parse(readFileSync(join(root,'.local-writable-sandbox/compiled-app.json'),'utf8'));}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
  if(preference.enabled!==true)return null;
  const target=resolve(root,preference.directory||'');
  const path=relative(resolve(root,'work'),target);
  if(!path||isAbsolute(path)||path.startsWith('..')||resolve(root,'work',path)!==target||!existsSync(join(target,'dist/server/index.js')))throw Error('Compiled preview must use a built local work directory.');
  return target;
}

export function compiledPreviewTarget(path,origin,adapterPort=54349) {
  const app=new URL(origin),url=new URL(path,app);
  if(app.protocol!=='http:'||app.hostname!=='127.0.0.1'||app.port!=='3038'||url.origin!==app.origin)throw Error('Loopback sandbox origin required.');
  if(url.pathname==='/local-db'||url.pathname.startsWith('/local-db/'))return {port:adapterPort,path:url.pathname.slice('/local-db'.length)+url.search};
  if(url.pathname.startsWith('/images/offline-snapshot/'))return {port:adapterPort,path:url.pathname.replace('/images/offline-snapshot/','/images/')+url.search};
  return {port:3039,path:url.pathname+url.search};
}

const staticTypes={'.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.avif':'image/avif','.gif':'image/gif','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.webmanifest':'application/manifest+json'};
export function localCompiledAsset(clientRoot,pathname) {
  try {
    const decoded=decodeURIComponent(pathname);
    if(decoded.includes('\\')||decoded.startsWith('/.'))return null;
    const type=staticTypes[extname(decoded).toLowerCase()];if(!type)return null;
    const root=realpathSync(clientRoot),file=realpathSync(resolve(root,'.'+decoded));
    const path=relative(root,file);
    if(!path||isAbsolute(path)||path.startsWith('..'))return null;
    const info=statSync(file);return info.isFile()?{file,type,size:info.size}:null;
  }catch{return null;}
}

export async function startLocalCompiledProxy(env,compiledDirectory) {
  if(env.FANZZY_ENV!=='local-test'||env.FANZZY_LOCAL_WRITABLE_SANDBOX!=='1')throw Error('Explicit local sandbox required.');
  const origin=env.FANZZY_LOCAL_APP_ORIGIN;
  const csp=auditContentSecurityPolicy(origin,env);
  const server=createServer((request,response)=>{
    try {
      if(request.headers.host!==new URL(origin).host)throw Error('Unexpected preview host.');
      const target=compiledPreviewTarget(request.url,origin,Number(env.FANZZY_LOCAL_DATABASE_PORT));
      // Vinext's current static metadata cache uses Windows backslashes as URL
      // keys. Serve the built public files here using canonical filesystem paths.
      const asset=target.port===3039&&['GET','HEAD'].includes(request.method)
        ?localCompiledAsset(join(compiledDirectory,'dist/client'),new URL(request.url,origin).pathname):null;
      if(asset){
        response.writeHead(200,{'content-type':asset.type,'content-length':asset.size,'content-security-policy':csp,'cache-control':'no-store','x-content-type-options':'nosniff','access-control-allow-origin':'*','cross-origin-resource-policy':'cross-origin'});
        if(request.method==='HEAD')response.end();else createReadStream(asset.file).on('error',()=>response.destroy()).pipe(response);
        return;
      }
      const upstream=httpRequest({hostname:'127.0.0.1',port:target.port,path:target.path,method:request.method,headers:{...request.headers,connection:'close'}},remote=>{
        response.writeHead(remote.statusCode||502,{...remote.headers,'content-security-policy':csp,'cache-control':'no-store'});
        remote.pipe(response);
      });
      upstream.on('error',()=>{if(!response.headersSent)response.writeHead(502,{'content-type':'application/json'});response.end('{"error":"Local app is starting. Please retry shortly."}');});
      request.on('aborted',()=>upstream.destroy());request.pipe(upstream);
    } catch {response.writeHead(403);response.end('Local preview request blocked.');}
  });
  await new Promise((ready,fail)=>{server.once('error',fail);server.listen(3038,'127.0.0.1',ready);});
  console.log('Compiled local preview ready on loopback 3038; application 3039, local database adapter only.');
  return server;
}
