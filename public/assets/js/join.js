'use strict';
const form=document.getElementById('join-form');
const message=document.getElementById('join-message');
const button=document.getElementById('join-submit');
form.addEventListener('submit',async event=>{
 event.preventDefault();
 button.disabled=true;
 message.textContent='Submitting your application...';
 try {
  const data=Object.fromEntries(new FormData(form).entries());
  const response=await fetch('/api/provider-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const result=await response.json();
  if(response.status<200||response.status>=300) throw new Error(result.error||'Application could not be submitted.');
  message.textContent=result.message+' Reference: '+result.application.id;
  form.reset();
 } catch(error) {
  message.textContent=error.message||'Connection error. Please try again.';
 } finally {
  button.disabled=false;
 }
});
