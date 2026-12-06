// 準備：捲到「影片」區
document.querySelector('#videos').scrollIntoView({ block: 'start', behavior: 'instant' });
await new Promise((r) => setTimeout(r, 400));
