'use strict';
(() => {
  const form = document.getElementById('service-request-form');
  const authMessage = document.getElementById('request-auth-message');
  const formMessage = document.getElementById('request-form-message');
  const requestList = document.getElementById('customer-requests-list');
  const submitButton = document.getElementById('request-submit');
  const make = (tag, cls, value) => { const el=document.createElement(tag); if(cls)el.className=cls; if(value!==undefined)el.textContent=value; return el; };
  function show(target, text, type='') { target.textContent=text; target.className=`request-message${type?` is-${type}`:''}`; }
  async function api(url, options={}) {
    const response=await fetch(url,{credentials:'same-origin',...options,headers:{Accept:'application/json',...(options.body?{'Content-Type':'application/json'}:{}),...(options.headers||{})}});
    const body=await response.json().catch(()=>({}));
    if(!response.ok){const error=new Error(body.error||'The request could not be completed.');error.status=response.status;throw error;}
    return body;
  }
  function render(requests){
    requestList.replaceChildren();
    if(!requests.length){requestList.append(make('p','request-muted','You have not submitted a service request yet.'));return;}
    requests.forEach(item=>{
      const row=make('article','customer-request-row');
      row.append(make('strong','',item.serviceTitle));
      row.append(make('p','',`${item.category.replaceAll('-',' ')} · ${item.city}, ${item.country}`));
      row.append(make('p','',item.description));
      row.append(make('span','customer-request-status',item.status.replaceAll('_',' ')));
      requestList.append(row);
    });
  }
  async function loadRequests(){const data=await api('/api/service-requests');render(data.requests||[]);}
  async function initialize(){
    try{
      const data=await api('/api/auth/me');
      if(data.user.accountType!=='customer'){show(authMessage,'Service requests are submitted from customer accounts. Sign in with a customer account to continue.','error');return;}
      authMessage.hidden=true;form.hidden=false;await loadRequests();
    }catch(error){
      if(error.status===401){show(authMessage,'Please sign in to submit a service request. Submitting a request is free.');const link=make('a','button button-dark','Sign in to MtaaLink');link.href='/login';authMessage.append(document.createTextNode(' '),link);}
      else show(authMessage,'We could not load your account. Please refresh and try again.','error');
    }
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(!form.reportValidity())return;
    const values=new FormData(form);
    const payload={serviceTitle:values.get('serviceTitle'),category:values.get('category'),city:values.get('city'),country:values.get('country'),phone:values.get('phone'),description:values.get('description'),contactSharingConsent:document.getElementById('request-consent').checked};
    submitButton.disabled=true;show(formMessage,'Submitting your request securely…');
    try{
      await api('/api/service-requests',{method:'POST',body:JSON.stringify(payload)});
      form.reset();document.getElementById('service-country').value='Kenya';
      show(formMessage,'Your request has been submitted. It will be shown to relevant approved providers only after MtaaLink review.','success');
      await loadRequests();
    }catch(error){show(formMessage,error.message,'error');}
    finally{submitButton.disabled=false;}
  });
  document.getElementById('year').textContent=new Date().getFullYear();
  initialize();
})();
