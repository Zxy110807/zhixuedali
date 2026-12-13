a=r.clone();
const ink=i.startsWith('Ink_'), glass=i.startsWith('Glass_'), logo=i==='Team_Logo';
const colors={Cel_Body:'#f3ece0',Cel_Body_Side:'#e3d6c4',Amber_Lightguide:'#f2b54a',Titanium_Fasteners:'#9aa3ab',Champagne_Index:'#e9c98f',Cel_Rings:'#ac9982',Label_Well:'#ddd2c4'};
if(ink||glass||logo){
    a=new Fr({name:i,color:ink?'#17151c':i==='Glass_Pane'?'#eef6ff':'#ffffff',map:logo?r.map:null,
        fog:false,toneMapped:false,side:0,transparent:glass||i==='Ink_Bezel',alphaTest:logo?.35:0,
        opacity:i==='Glass_Pane'?.16:i==='Glass_Glint'?.78:i==='Glass_Sweep'?.42:1,depthWrite:!glass});
}else{
    if(!colors[i])throw Error('Unknown cartridge part: '+i);
    a.color.set(colors[i]);a.metalness=0;a.roughness=.92;a.toneMapped=false;a.name=i;
}
let o=new qr(t,a);o.userData.surface=i;o.castShadow=i==='Cel_Body_Side';o.receiveShadow=!ink&&!glass&&!logo;
// Re-ink the solid lip after the flat pane tint but before highlights. Depth testing stays on.
o.renderOrder=({Glass_Pane:4,Ink_Bezel:5,Glass_Glint:6,Glass_Spark:7,Glass_Sweep:8})[i]||0;
/* OPTICAL_SETUP */
this.model.add(o);this.appearance.register(i,a,a);
if(i!=='Glass_Sweep'){
    let c=new yi(t,a,n);c.renderOrder=o.renderOrder;c.instanceMatrix.setUsage(Re);c.castShadow=o.castShadow;
    c.receiveShadow=o.receiveShadow;c.frustumCulled=false;this.instances.push(c);this.scene.add(c);
}
