'use strict';
require('dotenv').config();
const express=require('express');
const helmet=require('helmet');
const compression=require('compression');
const path=require('path');
const {rateLimit}=require('express-rate-limit');
const app=express();
const PORT=Number(process.env.PORT)||3000;
app.disable('x-powered-by');
app.use(helmet());
app.use(compression());
app.use(express.json({limit:'20kb'}));
app.use(express.urlencoded({extended:false,limit:'20kb'}));
app.use('/api',rateLimit({windowMs:900000,limit:100,standardHeaders:'draft-8',legacyHeaders:false}));
app.get('/api/health',(req,res)=>res.status(200).json({status:'ok',application:'MtaaLink',message:'Your world. Connected.'}));
const providerRoutes=require('./src/routes/providers');
app.use('/api',providerRoutes);
app.get('/join',(req,res)=>res.sendFile(path.join(__dirname,'public','join.html')));
app.get('/search',(req,res)=>res.sendFile(path.join(__dirname,'public','search.html')));
app.use(express.static(path.join(__dirname,'public')));
app.use((req,res)=>res.status(404).json({error:'Route not found.'}));
app.use((err,req,res,next)=>{console.error(err);res.status(500).json({error:'An unexpected server error occurred.'});});
async function start() {
  if (process.env.NODE_ENV === 'production') {
    const { migrate } = require('./src/db/migrate');
    await migrate();
  }

  app.listen(PORT, () => {
    console.log('MtaaLink running at http://localhost:' + PORT);
  });
}

start().catch(error => {
  console.error('MtaaLink startup failed:', error.message);
  process.exit(1);
});
