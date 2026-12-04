import {client,configured,syncServerSession,safeReturn} from './account-client.js';
import {mountAuth} from './auth-ui.js';
import {toolPages} from './navigation-target.js';
if(!document.querySelector('link[href^="account.css"]')){const css=document.createElement('link');css.rel='stylesheet';css.href='account.css';document.head.append(css);}
const nav=document.querySelector('.lz-appbar')||document.querySelector('.topbar');
if(nav){
 // The header may already render the account button (no layout jump on load).
 let button=nav.querySelector('.account-link');if(!button){button=document.createElement('button');button.type='button';button.className='account-link';button.setAttribute('aria-haspopup','dialog');button.textContent='Iniciar sesión';nav.append(button);}
 const label=button.querySelector('.lz-acc-label')||button;
 const dialog=document.createElement('dialog');dialog.className='auth-dialog';dialog.setAttribute('aria-label','Acceso a LZ Studio Tools');dialog.innerHTML='<button class="auth-close" type="button" aria-label="Cerrar">×</button><div class="auth-content"></div>';document.body.append(dialog);dialog.querySelector('.auth-close').onclick=()=>dialog.close();dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}});
 let signedIn=false;mountAuth(dialog.querySelector('.auth-content'),{onSuccess:async()=>{const pending=sessionStorage.getItem('lz-account-return');dialog.close();if(pending){sessionStorage.removeItem('lz-account-return');const {data}=await client.auth.getSession();await syncServerSession(data.session);location.href=safeReturn(pending);}else location.reload();}});
 button.onclick=()=>{if(signedIn)location.href='account.html';else dialog.showModal();};
 const current=location.pathname.split('/').pop();
 // Solo se saca al usuario de la herramienta si de verdad no tiene sesión o el servidor la rechaza.
 // Un corte de internet momentáneo ya no lo manda a la página de cuenta (se perdía el trabajo sin guardar).
 const update=async session=>{signedIn=Boolean(session);label.textContent=signedIn?'Mi cuenta':'Iniciar sesión';if(configured){try{await syncServerSession(session);}catch(error){if(error instanceof TypeError||!navigator.onLine)return;signedIn=false;label.textContent='Iniciar sesión';}}if(!signedIn&&toolPages.includes(current))location.replace('account.html?return='+encodeURIComponent(current+location.search));};
 if(configured){const {data}=await client.auth.getSession();await update(data.session);client.auth.onAuthStateChange((_event,session)=>{setTimeout(()=>update(session),0);});if(toolPages.includes(current))setInterval(async()=>{const {data}=await client.auth.getSession();await update(data.session);},60000);}
 document.addEventListener('click',event=>{const a=event.target.closest('a');if(!a||signedIn||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;const url=new URL(a.href,location.href);if(url.origin===location.origin&&toolPages.includes(url.pathname.split('/').pop())){event.preventDefault();sessionStorage.setItem('lz-account-return',url.pathname.split('/').pop()+url.search);dialog.showModal();}});
}
