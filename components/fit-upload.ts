'use client';
// Validate pixels before the first upload; strip metadata and shrink on device.
export async function imageFile(file:File,person:boolean) {
  if(!['image/png','image/webp','image/jpeg'].includes(file.type)||file.size>8_000_000)throw Error('Choose a JPEG, PNG, or WebP smaller than 8 MB.');
  const bitmap=await createImageBitmap(file);
  try{const {width:w,height:h}=bitmap;if(person&&(w<480||h<720||h<=w))throw Error('Use an upright photo at least 480 × 720 pixels.');
    const scale=Math.min(1,864/w,1296/h);const c=document.createElement('canvas');c.width=Math.round(w*scale);c.height=Math.round(h*scale);const ctx=c.getContext('2d');if(!ctx)throw Error('Could not read the photo.');ctx.drawImage(bitmap,0,0,c.width,c.height);
    if(person){const {FilesetResolver,PoseLandmarker}=await import('@mediapipe/tasks-vision');const pose=await PoseLandmarker.createFromOptions(await FilesetResolver.forVisionTasks('/mediapipe'),{baseOptions:{modelAssetPath:'/mediapipe/pose_landmarker_lite.task'},runningMode:'IMAGE',numPoses:2});
      try{const r=pose.detect(c);try{const lm=r.landmarks[0];if(r.landmarks.length!==1 || ![0,2,5,11,12,23,24].every(i=>lm[i].visibility>0.6&&lm[i].x>0&&lm[i].x<1&&lm[i].y>0&&lm[i].y<1) || Math.abs(lm[11].x-lm[12].x)*c.width<0.45*Math.abs(lm[11].y-lm[23].y)*c.height)throw Error('Use a front photo of one person with shoulders and hips visible.');}finally{r.close();}}finally{pose.close();}}
    return c.toDataURL('image/jpeg',0.82);
  }finally{bitmap.close();}
}
