export const GOLD_PRIMARY_HOST='spy-alpha-pro-1.onrender.com';
export function goldRuntimeRole(env=process.env){
  const host=String(env.RENDER_EXTERNAL_HOSTNAME||'').trim().toLowerCase();
  if(host)return host===GOLD_PRIMARY_HOST&&env.GOLD_RUNTIME_ROLE!=='READ_ONLY'?'PRIMARY':'READ_ONLY';
  if(String(env.RENDER||'').toLowerCase()==='true')return 'READ_ONLY';
  return env.GOLD_RUNTIME_ROLE==='READ_ONLY'?'READ_ONLY':'PRIMARY';
}
