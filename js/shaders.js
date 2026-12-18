// Stormcaller shaders (WebGL2 / GLSL ES 3.00). All art is procedural.
export const FS_TRI = `#version 300 es
void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2)); gl_Position=vec4(p*2.-1.,0.,1.); }`;

// ---------------------------------------------------------------- SCENE
export const SCENE = `#version 300 es
precision highp float;
uniform sampler2D uN;
uniform vec2 uRes;
uniform float uT,uA,uHz,uFlash,uBeam,uEnc;
uniform vec3 uHead;            // lighthouse x (q-space), headland scale, unused
uniform vec4 uL[8];            // light: q.x, uv.y, intensity, radius
uniform vec4 uLc[8];           // light colour
uniform int uNL;
uniform vec4 uRip[4];          // ripple: q.x, uv.y, age, strength
uniform int uNR;
out vec4 o;
#define S smoothstep
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return textureLod(uN,(i+f+.5)/256.,0.).r;}
float h1(float x){return fract(sin(x*127.1+311.7)*43758.5453);}
const mat2 M=mat2(1.6,1.2,-1.2,1.6);
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*n2(p);p=M*p;a*=.5;}return s/.969;}
float fbm3(vec2 p){float s=0.,a=.5;for(int i=0;i<3;i++){s+=a*n2(p);p=M*p;a*=.5;}return s/.875;}
const float CT=.65;   // cloud time scale: overall pace of the rolling
float bfbm(vec2 p,float lod){float s=0.,a=.5,k=1.;for(int i=0;i<5;i++){s+=a*(i>=2?1.-lod:1.)*abs(n2(p+vec2(.004,-.011)*uT*CT*k)*2.-1.);p=M*p;a*=.58;k*=1.7;}return s/.98;}   // billow: round lobes, sharp creases; finer octaves rise faster (boiling)
float cfield(vec2 p,float lod){return .78*bfbm(p,lod)+.34*fbm3(p*.4+vec2(7.,2.));}                                          // lobes + large-scale masses
float rid(vec2 p){float v=1.-abs(fbm3(p)*2.-1.);return v*v;}

vec3 glowAt(vec2 q,float spread){vec3 a=vec3(0);for(int i=0;i<8;i++){if(i>=uNL)break;vec2 d=q-uL[i].xy;float r=uL[i].w*spread;a+=uLc[i].rgb*uL[i].z*exp(-dot(d,d)/(r*r));}return a;}

// ---- headland profile, local units (x: across, y: up from horizon)
float topH(float x){
  float b=mix(-.06,.07,S(-.70,-.56,x));          // low outer ledge
  b=mix(b,.215,S(-.44,-.30,x));                    // sheer cliff up to the plateau
  b+=.02*S(.05,.35,x)*S(.8,.45,x);
  return b+.028*fbm3(vec2(x*6.,1.3))+.007*n2(vec2(x*45.,2.7))-.014;
}
float toeH(float x){return -.016-max(0.,x+.64)*.11+.014*n2(vec2(x*9.,5.1));}

vec3 skyBase(vec2 q){
  float sy=max(q.y-uHz,0.);
  vec3 c=mix(vec3(.035,.06,.085),vec3(.0015,.003,.009),pow(S(0.,.4,sy),.55));
  float gap=max(S(.45,.75,n2(vec2(q.x*1.2+3.,1.7))),exp(-pow((q.x-uHead.x+1.15*uHead.y)/(.3*uHead.y+.1),2.)));
  c+=vec3(1.,.42,.16)*exp(-sy*36.)*(.05+.95*gap)*.95;     // last ember of dusk in a gap on the horizon
  c+=vec3(.20,.42,.52)*exp(-sy*11.)*(.25+.75*gap)*.2;      // cold teal glow above it
  return c;
}
vec3 skyCheap(vec2 q){
  float sy=max(q.y-uHz,0.);
  vec3 c=skyBase(q);
  float z=.22/(sy+.035);
  float d=fbm3(vec2(q.x*z,z)*1.1+vec2(uT*.02,uT*.05));
  c=mix(c,vec3(.02,.025,.038),S(.42,.72,d)*(1.-exp(-sy*14.)*.7));
  c+=glowAt(q,1.25)*(.15+.45*d)+uFlash*vec3(.07,.09,.17);
  return c;
}

vec3 rockShade(vec2 q,vec2 lp,float topY,float wet,vec3 G,vec2 lampQ,float lampI){
  float warp=fbm3(vec2(lp.x*2.,lp.y*5.))*2.5;
  vec2 sp=vec2(lp.x*6.,lp.y*34.)+vec2(0.,warp);
  float s0=fbm(sp), sx=fbm(sp+vec2(.15,0.)), sy=fbm(sp+vec2(0.,.15));
  vec3 N=normalize(vec3((s0-sx)*7.,(s0-sy)*7.,1.));
  float crk=1.-abs(n2(vec2(lp.x*45.+warp*4.,lp.y*11.+lp.x*8.))*2.-1.); crk=S(.9,.99,crk)*S(.3,.6,n2(lp*vec2(9.,14.)));
  vec3 alb=mix(vec3(.045,.046,.052),vec3(.13,.12,.11),S(.3,.75,s0));
  float lich=S(.6,.85,n2(lp*vec2(70.,90.)+7.))*S(.4,.7,n2(lp*vec2(8.,10.)));
  alb=mix(alb,vec3(.17,.12,.06),lich*.4);                    // rusty lichen
  float dTop=topY-lp.y;
  float grass=S(.016+.01*n2(vec2(lp.x*90.,1.)),.0,dTop);
  alb=mix(alb,vec3(.035,.06,.03),grass);
  alb*=1.-crk*.45;
  vec3 amb=vec3(.016,.019,.03)*(.6+.4*N.y)+uFlash*vec3(.26,.30,.40)*(.25+.6*max(N.y,0.)+.5*grass);
  vec3 L=amb;
  float spec=0.;
  for(int i=0;i<8;i++){ if(i>=uNL)break;
    vec2 d=uL[i].xy-q; float r=uL[i].w*1.7;
    float fall=uL[i].z*exp(-dot(d,d)/(r*r));
    vec3 ld=normalize(vec3(d,.10));
    L+=uLc[i].rgb*fall*(max(dot(N,ld),0.)*1.6+.15);
    spec+=fall*pow(max(dot(N,normalize(ld+vec3(0,0,1))),0.),50.);
  }
  vec2 dl=lampQ-q; float lf=lampI*exp(-dot(dl,dl)/.006);
  L+=vec3(1.,.7,.4)*lf*(max(dot(N,normalize(vec3(dl,.05))),0.)+.1);
  vec3 c=alb*L*2.2;
  c+=(spec*vec3(.8,.85,1.)+uFlash*.25*pow(max(N.y,0.),6.))*wet*(.6+.4*s0)*.9;
  float rim=exp(-max(dTop,0.)/.004);
  c+=rim*(uFlash*vec3(.5,.6,.85)+G*.5)*.35;
  return c;
}

float rainL(vec2 q,float sc,float sp,float th){
  vec2 p=q*sc; p.x+=p.y*.22;
  float cx=floor(p.x); float r=h1(cx);
  float y=p.y*.45+uT*sp*(.75+.5*r)+r*31.;
  float cy=floor(y); float f=fract(y);
  float on=step(th,h1(cx*1.7+cy*3.3));
  float ax=abs(fract(p.x)-.5-(h1(cx+cy*.37)-.5)*.6);
  return on*S(.09,.0,ax)*S(0.,.55,f)*S(1.,.62,f);
}

void main(){
  vec2 uv=gl_FragCoord.xy/uRes; vec2 q=vec2((uv.x-.5)*uA,uv.y);
  float t=uT,hz=uHz,s=uHead.y;
  float hx=(q.x-uHead.x)/s, hy=(uv.y-hz)/s;
  vec3 G=glowAt(q,1.);
  float gI=dot(G,vec3(.33));
  // lighthouse frame
  float y0=topH(0.)-.004, H=.165;
  vec2 lampQ=vec2(uHead.x,hz+s*(y0+H*1.09));
  float ca=cos(uBeam), sa=sin(uBeam);
  float facing=pow(max(-sa,0.),3.);
  float lampSpill=.35+.65*facing;

  // ---- masks (soft coverage for anti-aliased silhouettes)
  float px=1.4/(uRes.y*s), pxs=1.4/uRes.y;
  float top=topH(hx), toe=toeH(hx);
  float aRock=S(-px,px,top-hy)*S(-px,px,hy-toe);
  float sc=hx+.80+.012*(n2(vec2(hy*25.,3.))-.5), sw=.034-hy*.22+.008*n2(vec2(hy*60.,3.))+.01*S(.0,-.03,hy);
  float sc2=hx+.90+.01*(n2(vec2(hy*30.,6.))-.5), sw2=.016-hy*.12+.005*n2(vec2(hy*70.,1.));
  float aSt=max(S(-px,px,sw-abs(sc))*S(-px,px,.085+.02*n2(vec2(hx*25.,8.))-hy)*S(-px,px,hy+.035),
                S(-px,px,sw2-abs(sc2))*S(-px,px,.045+.01*n2(vec2(hx*40.,2.))-hy)*S(-px,px,hy+.03));
  bool stack=aSt>aRock;
  float aR=max(aRock,aSt);
  float ty=(hy-y0)/H, thw=mix(.028,.018,ty);
  bool tower=ty>0.&&ty<1.&&abs(hx)<thw+px;
  bool gallery=ty>=1.&&ty<1.035&&abs(hx)<.03;
  bool rail=ty>=1.035&&ty<1.065&&abs(hx)<.03&&(fract(hx*160.)<.25||ty>1.058);
  bool lantern=ty>=1.035&&ty<1.15&&abs(hx)<.015;
  bool roof=ty>=1.15&&ty<1.25&&abs(hx)<.019*(1.-(ty-1.15)/.1)+.001;
  bool finial=length(vec2(hx,(ty-1.265)*H))<.004;
  float cxh=hx-.07, cyh=hy-y0;
  bool cottage=abs(cxh)<.042&&cyh>-.01&&(cyh<.032||(cyh<.032+.025*(1.-abs(cxh)/.046)));
  bool lh=tower||gallery||rail||lantern||roof||finial;
  float lhA=(lh||cottage)?1.:0.;
  if(tower&&!(gallery||cottage)) lhA=S(-px,px,thw-abs(hx));
  float fx=(q.x+uA*.5)/s;
  float fgTop=s*(.21-fx*.52+.045*fbm3(vec2(fx*4.,7.))+.012*n2(vec2(fx*35.,2.)));
  float aFg=S(-pxs,pxs,fgTop-uv.y);
  bool fg=aFg>.5;

  vec3 col=vec3(0.); float refl=0.;
  if(aR<.999&&lhA<.999&&aFg<.999){
    if(uv.y>=hz){
      // ================= SKY: heavy cumulonimbus / shelf-cloud masses, billowing lobes, rolling across the sky
      float sy=uv.y-hz; float tc=t*CT;
      col=skyBase(q);
      float z=.26/(sy*.85+.075);
      float asp=mix(1.35,1.,S(.5,1.4,uA));
      float wide=S(.5,1.4,uA);
      vec2 base=vec2(q.x*z,z*mix(.55,1.3,wide))*1.15*asp*mix(1.,.62,wide);
      // far, high deck: slow parallax layer that shows through the gaps
      float fdk=fbm3(base*.62+vec2(tc*.022,tc*.012)+13.);
      col=mix(col,vec3(.012,.016,.028)+vec3(.05,.07,.10)*S(.55,.8,fdk)*.35,S(.38,.62,fdk)*(1.-exp(-sy*9.))*.85);
      // main mass: steady drift, advance toward the viewer, internal churn (warp field evolving in opposing directions + slow boil)
      vec2 cp=base+vec2(tc*.085,tc*.03);
      vec2 w=vec2(fbm3(cp*.32+vec2(0.,tc*.025)),fbm3(cp*.32+vec2(5.2,1.3)-vec2(tc*.02,0.)));
      vec2 cq=cp+.9*w+.09/(1.+z*1.2)*vec2(sin(tc*.31+cp.y*1.7+w.x*3.),cos(tc*.27+cp.x*1.5+w.y*3.));
      float lod=(1.-S(.0,.3,sy))*.75;           // far toward the horizon the fine lobes fade, so distant cloud reads as big smooth masses
      float d0=cfield(cq,lod), dx=cfield(cq+vec2(.06,0.),lod), dz=cfield(cq+vec2(0.,.06),lod);
      vec2 g=vec2(dx-d0,dz-d0)/.06;
      float shelf=S(.35,.65,n2(cp*.12+vec2(tc*.01,0.)));
      float bil=fbm3(cq*3.3+vec2(tc*.1,-tc*.03));
      d0+=shelf*.12-.03+(bil-.5)*.12;
      float dens=S(.40,.74,d0);
      float haze=exp(-sy*13.);
      float gap=max(S(.45,.75,n2(vec2(q.x*1.2+3.,1.7))),exp(-pow((q.x-uHead.x+1.15*uHead.y)/(.3*uHead.y+.1),2.)));
      // moon (behind the deck, upper left) is the key light; directions below are in cloud space (y flipped)
      vec2 mq=vec2(-.32*min(uA,1.6),.88)-q; float md=length(mq*vec2(1.,1.3));
      vec2 mdir=mq/max(md,1e-3); vec2 Lc=vec2(mdir.x,-mdir.y);
      float dSh=cfield(cq+Lc*.2,lod);                                   // density between this point and the light = self-shadow
      float shadow=S(.38,.78,dSh)*(.35+.65*dens);
      float toL=-dot(g,Lc);                                         // >0: surface faces the light
      float facing=clamp(toL*.8,0.,1.), away=clamp(-toL*.8,0.,1.);
      float edge=1.-S(.0,.2,d0-.36);                                // thin rims at the cloud boundary
      float moonK=.2+.55*exp(-md*1.4);
      vec3 cc=mix(vec3(.013,.016,.026),vec3(.0010,.0012,.0028),pow(dens,.6));
      cc+=vec3(.15,.19,.29)*.5*facing*(1.-.94*shadow)*(.2+.8*dens)*moonK;                 // moonlit tops of lobes
      cc+=vec3(.50,.58,.76)*pow(facing,2.4)*edge*(1.-.7*shadow)*moonK*.7;                  // bright silver rims
      cc*=1.-.55*away*dens;                                                                  // deep shadowed undersides
      float rimH=clamp(away*1.1,0.,1.)*(1.-dens*.35);
      cc+=vec3(1.,.52,.26)*rimH*exp(-sy*8.)*(.1+.9*gap)*.38+vec3(.22,.38,.5)*rimH*exp(-sy*2.5)*.08;   // dusk glow on undersides near the horizon
      // lightning inside the clouds: body glow + relief toward the source
      vec3 li=vec3(0);
      for(int i=0;i<8;i++){ if(i>=uNL)break;
        vec2 d=q-uL[i].xy; float r=uL[i].w; float dd=dot(d,d);
        float fall=uL[i].z*exp(-dd/(r*r));
        vec2 dir=-d/sqrt(dd+1e-5);
        float rel=clamp(.45+dot(g,vec2(dir.x,-dir.y))*.38,0.,1.7);
        li+=uLc[i].rgb*(fall*(.05+2.1*pow(dens,1.4)*rel*rel+.12*(1.-dens))+uL[i].z*.06*exp(-dd/(r*r*2.5))*(.2+dens));
      }
      li*=.25+1.9*bil*bil*bil;
      cc+=li*(1.-haze*.5)*vec3(.92,.95,1.05)+uFlash*vec3(.06,.08,.18)*(.06+.94*dens*dens*dens);
      col+=vec3(.5,.58,.72)*(exp(-md*md*90.)*.8+exp(-md*3.)*.04);
      float cover=S(.25,.44,d0);
      col=mix(col+li*.15,cc,cover*(1.-haze*.55));
      col*=mix(.74,1.,exp(-md*1.8));                                   // heavier overall: dim the deck away from the moon
      // distant rain curtains hanging over the sea
      float shaft=fbm3(vec2(q.x*7.+sy*3.-t*.06,sy*.8-t*.25));
      float sh=S(.45,.8,shaft)*(1.-S(.04,.22,sy))*S(.35,.65,n2(vec2(q.x*1.6-t*.015,9.)));
      col=mix(col,vec3(.05,.065,.085)+G*.4+uFlash*.2,sh*.4);
      // low scud racing under the deck
      vec2 sp=q*vec2(1.,1.7)*2.1+vec2(t*.07,0.);
      float sd=fbm(sp+vec2(fbm3(sp*.5+t*.04)*1.2,0.));
      float sm=S(.52,.78,sd)*S(hz+.10,hz+.42,uv.y);
      vec3 scud=vec3(.010,.012,.018)+G*(.4+.5*sd)+uFlash*vec3(.18,.2,.28);
      col=mix(col,scud,sm*.88);
      // far hills + village on the opposite shore
      float hillR=S(uHead.x-.62*s,uHead.x-1.0*s,q.x);
      float hillT=hz+s*hillR*(.006+.034*fbm3(vec2(q.x*3./s,4.)));
      if(uv.y<hillT){
        col=vec3(.03,.04,.05)+skyBase(q)*.25+G*.18+uFlash*vec3(.1,.12,.16);
      }
      float cx=floor(q.x*120./s);
      float hh=h1(cx+3.);
      if(hh>.7&&hillR>.5&&n2(vec2(q.x*5./s,2.))>.5){
        float ly=hz+s*.003+h1(cx*3.1)*max(hillT-hz-s*.006,0.);
        vec2 lp=vec2((cx+.5)*s/120.,ly);
        vec2 dd=(q-lp)/s;
        float tw=.75+.25*sin(t*(2.+hh*3.)+hh*40.);
        col+=vec3(1.,.62,.28)*(exp(-dot(dd,dd)/.0000035)*1.6+exp(-dot(dd,dd)/.00004)*.12)*tw;
      }
    }else{
      // ================= SEA
      float dy=hz-uv.y;
      vec3 rd=normalize(vec3(q.x,-dy,1.));
      float z=.055/max(dy,.0007);
      float pk=mix(1.75,1.,S(.5,1.4,uA)); vec2 P=vec2(q.x*z,z)*14.*pk;
      float Pz=P.y;
      float h=0.; vec2 g=vec2(0);
      #define W(DX,DZ,K,A,SP) { vec2 d=normalize(vec2(DX,DZ)); float lf=clamp(1.6-K*Pz*Pz/500.,0.,1.); float ph=dot(d,P)*K+t*SP; float sn=sin(ph); h+=A*lf*(sn+.35*sn*sn); g+=A*lf*K*d*cos(ph)*(1.+.7*sn); }
      W(.2,1.,1.6,.070,.9) W(-.6,1.,2.7,.042,1.25) W(.85,.5,4.6,.024,1.7) W(-.25,1.,7.5,.014,2.3) W(.55,-1.,12.,.009,3.0) W(-.9,.3,19.,.0055,3.8) W(.35,1.,29.,.0032,4.7) W(-.7,-.6,43.,.002,5.8)
      float fade=clamp(1.5-Pz*Pz/900.,0.,1.);
      vec2 np=P*vec2(1.4,2.2)+vec2(t*.25,t*.75);
      float n0=rid(np), nx=rid(np+vec2(.06,0)), nz=rid(np+vec2(0,.06));
      g+=vec2(nx-n0,nz-n0)/.06*.045*fade; h+=(n0-.6)*.07*fade;
      float fade2=clamp(1.5-Pz*Pz/250.,0.,1.);
      vec2 np2=P*vec2(4.5,6.5)+vec2(-t*.5,t*1.3);
      float m0=n2(np2), mx=n2(np2+vec2(.12,0)), mz=n2(np2+vec2(0,.12));
      g+=vec2(mx-m0,mz-m0)/.12*.085*fade2;
      float fade3=clamp(1.5-Pz*Pz/40.,0.,1.);
      vec2 np3=P*vec2(13.,17.)+vec2(t*.9,t*2.1);
      float k0=n2(np3), kx=n2(np3+vec2(.15,0)), kz=n2(np3+vec2(0,.15));
      g+=vec2(kx-k0,kz-k0)/.15*.11*fade3;
      vec3 N=normalize(vec3(-g.x,1.,-g.y));
      vec3 r=reflect(rd,N); r.y=abs(r.y)+.002;
      vec2 rq=vec2(r.x/r.z,hz+r.y/r.z);
      vec3 rc=skyCheap(rq);
      float fres=.02+.98*pow(1.-max(dot(N,-rd),0.),5.);
      float crest=S(.0,.09,h);
      vec3 deep=vec3(.001,.006,.009)+vec3(.0,.07,.06)*crest*(.10+uFlash*1.4+gI*1.2+.25*exp(-dy*30.))+G*.04;
      col=mix(deep,rc,fres*.75)*(.55+.6*S(-.06,.09,h));
      // glitter paths under lights in the sky, and under the lighthouse lamp
      for(int i=0;i<8;i++){ if(i>=uNL)break;
        if(uL[i].y>hz){ vec3 ld=normalize(vec3(uL[i].x,uL[i].y-hz,1.)); vec3 hv=normalize(ld-rd);
          col+=uLc[i].rgb*uL[i].z*pow(max(dot(N,hv),0.),220.)*5.; }
      }
      { vec3 ld=normalize(vec3(lampQ.x,lampQ.y-hz,1.)); vec3 hv=normalize(ld-rd);
        col+=vec3(1.,.72,.42)*pow(max(dot(N,hv),0.),500.)*(1.5+5.*facing)*exp(-abs(q.x-lampQ.x)*1.5); }
      // village light reflections
      float hillR=S(uHead.x-.62*s,uHead.x-1.0*s,q.x);
      float cx=floor(q.x*120./s+g.x*1.2);
      float hh=h1(cx+3.);
      if(hh>.7&&hillR>.5&&n2(vec2(q.x*5./s,2.))>.5) col+=vec3(1.,.6,.28)*.5*exp(-dy*50./s)*S(.25,.0,abs(fract(q.x*120./s+g.x*1.2)-.5))*(.5+.5*sin(uv.y*900.+t*4.));
      // whitecaps & foam streaks
      float br=fbm3(P*vec2(.9,1.3)+vec2(t*.05,t*.12));
      float foam=S(.05,.10,h+(br-.5)*.10)*fade*S(.40,.62,fbm3(P*2.2+t*.2))+S(.62,.85,n0)*S(.03,.09,h)*fade*.8;
      foam+=S(.60,.82,fbm3(vec2(P.x*2.,P.y*.6)+vec2(t*.1,t*.3)))*.22*fade;
      // surf against the headland
      if(hx>-.70){
        float dt=hy-toeH(hx);
        float surge=.55+.45*sin(t*.9+hx*5.);
        foam+=exp(dt/(.012+.02*surge))*S(.25,.7,fbm3(vec2(hx*25.,hy*40.)+t*.6))*1.3;
      }
      { float dst=uv.y-fgTop; float surge=.55+.45*sin(t*1.1+fx*4.);
        foam+=exp(-dst/(s*(.01+.02*surge)))*S(.3,.7,fbm3(vec2(fx*20.,uv.y*60./s)+t*.7))*S(.6,.3,fx); }
      // ripples from strikes on the water
      for(int i=0;i<4;i++){ if(i>=uNR)break;
        float rdy=max(hz-uRip[i].y,.002); float rz=.055/rdy; vec2 Pi=vec2(uRip[i].x*rz,rz)*14.; rz*=14.;
        float age=uRip[i].z; float dd=length((P-Pi)*vec2(1.,1.));
        float rr=age*.9*rz*.25;
        float ring=exp(-pow((dd-rr)/(.04*rz*.25+.02),2.))*exp(-age*1.4);
        float boil=exp(-dd*dd/(.02*rz*rz*.06+.001))*exp(-age*2.5);
        foam+=(ring*.8+boil*1.2)*uRip[i].w;
      }
      foam=clamp(foam,0.,1.2);
      vec3 fc=vec3(.075,.085,.095)+uFlash*vec3(.35,.38,.48)+G*.35+vec3(1.,.7,.4)*.02*lampSpill;
      col=mix(col,fc,clamp(foam,0.,1.)*.85);
      col+=G*.06*(.5+N.x*2.);
      refl=fres*(1.-clamp(foam,0.,1.));
      // sea mist near the horizon
      float mist=exp(-dy*14.)*(.35+.65*fbm3(vec2(q.x*2.5-t*.05,dy*25.)));
      col=mix(col,skyBase(vec2(q.x,hz+.01))*.7+G*.25+uFlash*.2,mist*.55);
    }
  }
  if(aR>.001&&lhA<.999&&aFg<.999){
    float wet=.35+.65*S(.10,.0,hy-toe);
    vec2 lp=stack?vec2(hx*1.4,hy*1.4):vec2(hx,hy);
    float tp=stack?.09*1.4:top;
    vec3 rc=rockShade(q,lp,tp,wet,G,lampQ,.9);
    float surge=pow(.5+.5*sin(t*.9+hx*5.),3.);
    float spray=exp(-(hy-toe)/(.012+.05*surge))*S(.35,.75,fbm3(vec2(hx*18.,hy*20.-t*1.2)));
    rc=mix(rc,vec3(.09,.10,.11)+uFlash*.4+G*.4,clamp(spray,0.,1.)*.75);
    col=mix(col,rc,aR); refl*=1.-aR;
  }
  if(lhA>.001&&aFg<.999){
    vec3 lc;
    if(lantern&&!rail){
      float mull=S(.15,.0,abs(fract(hx*120.+uBeam*3.)-.5));
      lc=vec3(1.,.82,.5)*(2.5+6.*facing)*(1.-mull*.6);
    }else if(cottage&&!tower){
      bool roofC=cyh>=.032;
      vec3 alb=roofC?vec3(.05,.03,.03):vec3(.32,.31,.30);
      lc=alb*(vec3(.012,.015,.025)+uFlash*vec3(.3,.33,.42)*(roofC?1.2:.6)+G*.5+vec3(1.,.7,.4)*.08*lampSpill);
      vec2 wv=vec2(abs(abs(cxh)-.02),cyh-.014);
      if(!roofC&&wv.x<.006&&abs(wv.y)<.007) lc=vec3(1.,.6,.25)*(.8+.2*sin(t*1.7+cxh*90.));
    }else{
      float nx=clamp(hx/max(thw,.001),-1.,1.);
      vec3 N=vec3(nx,0.,sqrt(1.-nx*nx));
      bool red=fract(ty*2.5)<.5&&tower;
      vec3 alb=red?vec3(.42,.06,.05):vec3(.62,.62,.60);
      if(roof||finial||rail||gallery) alb=vec3(.06,.07,.07);
      vec3 L=vec3(.010,.013,.022)+uFlash*vec3(.32,.36,.5)*(.4+.6*N.z);
      for(int i=0;i<8;i++){ if(i>=uNL)break; vec2 d=uL[i].xy-q; float rr=uL[i].w*1.7;
        L+=uLc[i].rgb*uL[i].z*exp(-dot(d,d)/(rr*rr))*(max(dot(N,normalize(vec3(d,.15))),0.)*1.5+.1); }
      L+=vec3(1.,.72,.42)*(.12+.25*facing)*S(.6,1.,ty);
      lc=alb*L*2.;
      lc+=pow(max(N.z,0.),8.)*(uFlash*.25+gI*.15)*vec3(.8,.85,1.);
      vec2 wv=vec2(hx,fract(ty*2.5+.25)-.5);
      if(tower&&abs(wv.x)<.003&&abs(wv.y)<.07&&ty<.9&&ty>.15) lc=vec3(1.,.65,.3)*.55;
    }
    col=mix(col,lc,lhA); refl*=1.-lhA;
  }
  if(aFg>.001){
    vec2 lp=vec2(fx,uv.y/s);
    vec3 fc=rockShade(q,lp*1.3,fgTop/s*1.3,.75,G,lampQ,0.)*.75;
    col=mix(col,fc,aFg); refl*=1.-aFg;
  }

  // ---- lighthouse beam, halo & glare (atmospheric, over everything but the foreground)
  {
    vec2 v=q-lampQ;
    float along=v.x*sign(ca);
    float bm=0.;
    if(along>0.){
      float spr=.06*along+.004*s;
      bm=exp(-pow((v.y+along*.04)/spr,2.))*exp(-along*.9/max(abs(ca),.2))*(.25+.75*abs(ca));
      bm*=.45+.9*fbm3(vec2(v.x*5.-t*.35,v.y*16.+t*.1));
      if(lh&&!lantern) bm*=step(0.,abs(hx)-.02);
    }
    float rl=length(v/s);
    float halo=exp(-rl/(.012+.05*facing))*(.6+2.5*facing)+exp(-rl/.18)*.08*(1.+facing);
    float streak=exp(-abs(v.y)/(.0025*s))*exp(-abs(v.x)/(.35*facing*s+.01))*facing*.8;
    col+=vec3(1.,.78,.5)*(bm*.55+halo+streak)*(1.-aFg);
  }
  // ---- rain, catching every light
  float rn=rainL(q,110.,2.4,.6)*.3+rainL(q,55.,3.4,.7)*.45+rainL(q,26.,4.8,.82)*.7;
  vec2 vl=q-lampQ;
  vec3 rl=vec3(.22,.25,.30)*(.16+uFlash*.55)+G*.5+vec3(1.,.75,.45)*exp(-dot(vl,vl)/(.02*s))*(.6+facing);
  col+=rn*rl*.42;
  col=max(col,0.);
  o=uEnc>.5?vec4(sqrt(clamp(col/4.,0.,1.)),refl):vec4(col,refl);
}`;

// ---------------------------------------------------------------- BOLTS (instanced capsules, MAX-blended)
export const BOLT_VS = `#version 300 es
in vec2 aC; in vec4 aSeg; in vec3 aP;
uniform vec2 uRes;
out vec2 vP; out vec4 vSeg; out vec3 vPr;
void main(){
  vec2 a=aSeg.xy,b=aSeg.zw; vec2 d=b-a; float L=length(d);
  vec2 dir=L>1e-4?d/L:vec2(1.,0.); vec2 nr=vec2(-dir.y,dir.x);
  float R=max(aP.x*7.5+5.,aP.x*22.);   // wide enough that big plasma glows (charge / diffuse attachment) fade out before the quad edge
  vec2 p=mix(a,b,aC.x*.5+.5)+dir*aC.x*R+nr*aC.y*R;
  vP=p; vSeg=aSeg; vPr=aP;
  gl_Position=vec4(p/uRes*2.-1.,0.,1.);
}`;
export const BOLT_FS = `#version 300 es
precision highp float;
in vec2 vP; in vec4 vSeg; in vec3 vPr;
out vec4 o;
void main(){
  vec2 pa=vP-vSeg.xy, ba=vSeg.zw-vSeg.xy;
  float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.,1.);
  float d=length(pa-ba*h);
  float w=vPr.x, I=vPr.y;
  float core=exp(-d*d/(w*w)*1.3);
  float glow=exp(-d/(w*2.))*.6+exp(-d/(w*5.5))*.22;
  vec3 tint=vPr.z>.5?vec3(.75,.55,1.):mix(vec3(.75,.45,1.),vec3(.55,.65,1.),smoothstep(.04,.4,I));
  vec3 c=vec3(1.,.98,1.)*core*1.7+tint*glow;
  o=vec4(c*I*.25,1.);
}`;

// ---------------------------------------------------------------- BLUR / COMPOSITE
export const BLUR = `#version 300 es
precision highp float;
uniform sampler2D uTex; uniform vec2 uTexel; uniform vec2 uOut; uniform float uOff;
out vec4 o;
void main(){
  vec2 uv=gl_FragCoord.xy/uOut; vec2 k=uTexel*(uOff+.5);
  o=(texture(uTex,uv+vec2(k.x,k.y))+texture(uTex,uv+vec2(-k.x,k.y))+texture(uTex,uv+vec2(k.x,-k.y))+texture(uTex,uv+vec2(-k.x,-k.y)))*.25;
}`;

export const COMPOSITE = `#version 300 es
precision highp float;
uniform sampler2D uScene,uBolt,uB1,uB2,uGlass;
uniform vec2 uRes,uShake;
uniform float uT,uHz,uFlash,uEnc,uExpo,uDiffuse;
uniform vec2 uDiffC;
uniform vec4 uGlassP;   // x,y: impact (uv, y up); z: alpha; w: propagation radius (css px)
uniform vec2 uGlassQ;   // css width, css height
out vec4 o;
#define S smoothstep
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){
  vec2 uv=gl_FragCoord.xy/uRes;
  // ---- cracked glass: each shard is a slightly tilted pane -> the storm behind it is refracted (shifted) by its tilt,
  // and tilted shards catch a faint Fresnel sheen that flares when lightning flashes.
  vec2 gOff=vec2(0.); float gSheen=0.; float gA=0.;
  if(uGlassP.z>.001){
    vec4 gm=texture(uGlass,uv);
    vec2 n=(gm.rg-.5)*(2./.94);
    vec2 cssP=vec2(uv.x*uGlassQ.x,(1.-uv.y)*uGlassQ.y);
    vec2 imp=vec2(uGlassP.x*uGlassQ.x,(1.-uGlassP.y)*uGlassQ.y);
    float inR=1.-smoothstep(uGlassP.w-6.,uGlassP.w+2.,distance(cssP,imp));
    gA=uGlassP.z*inR;
    // displacement in css px (x right, y down) -> uv (y up)
    vec2 dpx=n*3.0*gA;
    gOff=vec2(dpx.x/uGlassQ.x,-dpx.y/uGlassQ.y);   // css px -> uv
    float tilt=length(n);
    vec3 N=normalize(vec3(n*1.1,1.));
    vec3 V=normalize(vec3((uv-.5)*vec2(uRes.x/uRes.y,1.)*.5,1.));
    // faint sky reflection off the tilted pane (Fresnel grows as the pane tilts away from the viewer)
    float fres=pow(1.-max(dot(N,V),0.),2.2);
    // narrow specular glint: only shards whose tilt lines up with the light flash bright
    vec3 Ld=normalize(vec3(-.35,.55,.75));
    float sp=pow(max(dot(reflect(-Ld,N),V),0.),60.);
    float lit=clamp(uFlash*1.1+uDiffuse*1.3,0.,1.6);
    float tone=(gm.b-.5);                                   // per-shard variation
    gSheen=gA*((fres*tilt*.018+.0015*tilt)*(0.5+.9*lit) + sp*(.015+.5*lit) + tone*.016*lit);
  }
  vec2 su=uv+uShake+gOff;
  vec2 uvb=uv+gOff;
  vec4 s=texture(uScene,su);
  vec3 c=uEnc>.5?s.rgb*s.rgb*4.:s.rgb;
  float refl=s.a;
  vec3 b=texture(uBolt,uvb).rgb*4.;
  vec3 bl=texture(uB1,uvb).rgb*4.*1.0+texture(uB2,uvb).rgb*4.*vec3(1.2,1.35,1.6); bl=bl/(1.+dot(bl,vec3(.3,.4,.3))*.45);
  if(refl>.001){
    float dy=uHz-uv.y;
    vec2 r=vec2(uv.x+(sin(uv.y*380.+uT*2.3)+.6*sin(uv.y*170.-uT*1.4+uv.x*30.))*.0035*(1.+dy*4.),uHz+dy*.95+sin(uv.x*70.+uT*1.7)*.002);
    vec3 rb=texture(uB1,r).rgb*4.*1.2+texture(uB2,r).rgb*4.*.9+texture(uBolt,r).rgb*4.*.35;
    c+=rb*refl*S(0.,.01,dy);
  }
  // 10 s hold: massive diffuse discharge. Screen-wide white-violet plasma bloom, brightest around the fingertip,
  // with soft ionised cloud structure. Applied to the scene BEFORE the bolts are added, so the converging
  // trunks and the bolt bloom still read as bright plasma against the glowing sky.
  if(uDiffuse>.001){
    vec2 dq=(uv-uDiffC)*vec2(uRes.x/uRes.y,1.);
    float dr=length(dq);
    float sheet=.62+.38*exp(-dr*dr*1.6);
    float haze=.85+.15*sin(uv.x*23.+uT*3.) *sin(uv.y*17.-uT*2.2);
    vec3 pc=mix(vec3(.50,.42,.80),vec3(.80,.76,.98),exp(-dr*2.2));   // luminous violet plasma; white only where the bolts add
    c=mix(c,pc,clamp(uDiffuse*sheet*haze,0.,.97));
  }
  c+=b+bl;
  c*=(1.+uFlash*.2)*uExpo;
  c+=vec3(.80,.86,1.)*max(gSheen,0.);
  c=aces(c*1.25);
  // grade: cool shadows, warm highlights, a touch more saturation
  float l=dot(c,vec3(.2126,.7152,.0722));
  c=mix(vec3(l),c,1.18);
  c+=vec3(-.004,.002,.012)*(1.-l);
  c=pow(max(c,0.),vec3(1./2.2));
  vec2 vq=(uv-.5)*vec2(1.,.85);
  c*=mix(.55,1.,S(.85,.25,length(vq)));
  c+=(hash(gl_FragCoord.xy+fract(uT*7.)*91.)-.5)*(3.5/255.);
  o=vec4(c,1.);
}`;
