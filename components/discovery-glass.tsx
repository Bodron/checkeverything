"use client";
import dynamic from 'next/dynamic';
const FluidGlass = dynamic(() => import('@/components/react-bits/FluidGlass'), {ssr:false,loading:()=> null});
export function DiscoveryGlass() {
  return <div className="discovery-glass">
    <h1 id="page-title" className="sr-only">CHECKEVERYTHING</h1>
    <div aria-hidden="true" className="discovery-glass-scene">
      <div className="glass-fallback">CHECKEVERYTHING</div>
      <FluidGlass text="CHECKEVERYTHING" shape="lens" shapes={['lens']} textColor="#ffffff" background="#000000" fontFamily={'"Avenir Next", Arial, sans-serif'} fontWeight={800} size={180} refraction={1.15} dispersion={0.25} reflection={0.7} shadow={0.15} elevation={0.1} interaction="follow" smoothness={0.65} wobble={0.15} spin={0} idle={false} morphOnClick={false} position={[0.64,0.5]} maxDevicePixelRatio={1.5} />
    </div>
  </div>;
}
