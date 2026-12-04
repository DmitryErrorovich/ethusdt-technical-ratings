// SPDX-License-Identifier: MPL-2.0
const {consumer,retry}=require('../cloud.cjs');
const {built}=require('../cloud-build.json');
let handle;
module.exports=async (req,res)=>{
  if(!handle){
    const {QueueClient}=await import('@vercel/queue');
    const queue=new QueueClient();
    const run=consumer({env:process.env,built,send:queue.send.bind(queue)});
    handle=queue.handleNodeCallback(run,{visibilityTimeoutSeconds:150,retry});
  }
  return handle(req,res);
};
