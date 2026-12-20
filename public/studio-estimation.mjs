// Load the readers, export tools and chart only when the analysis window opens.
export async function openEstimation(ctx,change) {
  const {mountEstimation}=await import('./estimation-panel.mjs');
  mountEstimation(ctx,change);
}
