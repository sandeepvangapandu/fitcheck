// Test-only output of a stub vision provider. Not imported by shipping code or the release ZIP.
export const FilesetResolver = { forVisionTasks: async () => ({}) };
export const PoseLandmarker = { async createFromOptions() {
  let i=0;
  return { close() {}, detectForVideo(video) {
    const phase=Math.min(4,Math.floor(i++ / 16)), side=phase%2===1;
    const sx=(side?.045:.18)*Math.min(1,video.videoHeight/video.videoWidth);
    const lm=Array.from({length:33},()=>({x:.5,y:.16,visibility:phase===2?0:1}));
    for (const [index,x,y] of [[11,.5-sx,.3],[12,.5+sx,.3],[15,.12,.38],[16,.88,.38],[23,.5-sx*.5,.57],[24,.5+sx*.5,.57],[27,.45,.92],[28,.55,.92],[29,.45,.92],[30,.55,.92],[31,.45,.92],[32,.55,.92]]) lm[index]={x,y,visibility:1};
    const data=new Float32Array(96*160);
    for(let y=10;y<=150;y++) { const half=side?9:15;data.fill(1,y*96+48-half,y*96+48+half); }
    return {landmarks:[lm],segmentationMasks:[{width:96,height:160,getAsFloat32Array:()=>data}],close(){}};
  }};
}};
