// Coordinates are baked in glTF space: pane .230, reflection geometry .232.
// No clip-space offset; the ordinary scene depth buffer handles occlusion.
if (i === 'Glass_Sweep') {
    this.glassSweep = o; o.visible = false;
    this.sweepStart = -Infinity; this.sweepPhase = {value:0};
    this.sweepMotion = matchMedia('(prefers-reduced-motion: reduce)');
    a.customProgramCacheKey = () => 'cassette-sweep-v2';
    a.onBeforeCompile = shader => {
        shader.uniforms.glassPhase = this.sweepPhase;
        shader.vertexShader = 'varying vec2 glassXY;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nglassXY=position.xy;');
        shader.fragmentShader = 'uniform float glassPhase; varying vec2 glassXY;\n' + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
            float offset = abs(glassXY.x - .62*(glassXY.y-1.85) - mix(-3.8,3.8,glassPhase));
            if(offset>.20) discard;
            if(glassXY.y>2.78 && ((glassXY.x < -.83 && glassXY.x > -1.9) || (glassXY.x > .98 && glassXY.x < 1.80))) discard;
            diffuseColor.a *= 1.-smoothstep(.16,.20,offset);`);
    };
}
