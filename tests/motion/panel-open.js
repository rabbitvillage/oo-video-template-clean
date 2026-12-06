// 準備：捲到「影片」區，並打開標籤面板
document.querySelector('#videos').scrollIntoView({ block: 'start', behavior: 'instant' });
await new Promise((r) => setTimeout(r, 400));
document.querySelector('#find-toggle').click();
await new Promise((r) => setTimeout(r, 600));
