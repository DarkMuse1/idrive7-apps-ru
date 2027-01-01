'use strict';
const {isProfile}=require('./audio-profiles');
const {MixedOutput}=require('./pcm-output');
const {isWav}=require('./audio-trial');
const {WavOutput}=require('./wav-output');
const {AlsaOutput}=require('./alsa-output');
const {createConverterOutput}=require('./converter-output');
const mix=require('./mixer-settings'),history=require('./overlay-history');
class AudioOutput {
 constructor(service,options){this.s=service;this.options=options||{};this.profiles={};this.alsa=new AlsaOutput(service,options);this.fifo=new MixedOutput(service,options);this.converter=createConverterOutput(service,this.options,false);}
 get running(){return (this.pulseDsp&&this.pulseDsp.running)||(this.pulsePro&&this.pulsePro.running)||(this.pulseClean&&this.pulseClean.running)||(this.pulse&&this.pulse.running)||Object.keys(this.profiles).map(k=>this.profiles[k].running).find(Boolean)||(this.stableConverter&&this.stableConverter.running)||this.alsa.running||this.converter.running||(this.overlayConverter&&this.overlayConverter.running)||this.fifo.running||(this.overlayAlsa&&this.overlayAlsa.running)||(this.overlayFifo&&this.overlayFifo.running);}
 get overlayRoute(){if(!this.overlayAdapter)this.overlayAdapter=new (require('./overlay-output').OverlayOutput)(this.s,this.options);return this.overlayAdapter;}
 prewarm(){
  if(!['pulse-pro','pulse-dsp'].includes(this.s.audioBackend)||!this.s.audioOverlay||this.s.diagnosticBusy||this.s.fileFallback)return false;
  const levels=mix.get(this.s,this.options);
  if(levels.voice===0&&levels.beeper===0)return false;
  return this.current.prewarm();
 }
 get current(){
  if(this.s.audioBackend==='pulse-dsp'){
   if(!this.s.audioOverlay)throw Error('DSP Mix requires Overlay fallback');
   if(!this.pulseDsp)this.pulseDsp=require('./pulse-output').createPulseOutput(this.s,Object.assign({},this.options,{clean:true,pro:true,hybrid:true}));
   return this.pulseDsp;
  }
  if(this.s.audioBackend==='pulse-pro'){
   if(!this.s.audioOverlay)throw Error('Pulse Pro requires Overlay');
   if(!this.pulsePro)this.pulsePro=require('./pulse-output').createPulseOutput(this.s,Object.assign({},this.options,{clean:true,pro:true}));
   return this.pulsePro;
  }
  if(isWav(this.s.audioBackend)){
   if(!this.s.audioOverlay)throw Error('WAV requires Overlay');
   const key=this.s.audioBackend;
   if(!this.profiles[key])this.profiles[key]=new WavOutput(this.overlayRoute,this.options,key);
   return this.profiles[key];
  }
  if(this.s.audioBackend==='pulse-clean'){
   if(!this.s.audioOverlay)throw Error('Pulse Clean requires Overlay');
   if(!this.pulseClean)this.pulseClean=require('./pulse-output').createPulseOutput(this.s,Object.assign({},this.options,{clean:true}));
   return this.pulseClean;
  }
  if(this.s.audioBackend==='pulse'){if(!this.s.audioOverlay)throw Error('PulseAudio requires Overlay');if(!this.pulse)this.pulse=require('./pulse-output').createPulseOutput(this.s,this.options);return this.pulse;}
  if(isProfile(this.s.audioBackend)){if(!this.s.audioOverlay)throw Error('Converter profile requires Overlay');const b=this.s.audioBackend;if(!this.profiles[b])this.profiles[b]=createConverterOutput(this.s,Object.assign({},this.options,{stable:true,profile:b}),true);return this.profiles[b];}
  if(this.s.audioBackend==='converter-stable'){if(!this.s.audioOverlay)throw Error('Stable Converter requires Overlay');if(!this.stableConverter)this.stableConverter=createConverterOutput(this.s,Object.assign({},this.options,{stable:true}),true);return this.stableConverter;}
  if(!this.s.audioOverlay)return this.s.audioBackend==='converter'?this.converter:this.s.audioBackend==='alsa'?this.alsa:this.fifo;
  if(this.s.audioBackend==='converter'){if(!this.overlayConverter)this.overlayConverter=createConverterOutput(this.s,this.options,true);return this.overlayConverter;}
  if(this.s.audioBackend==='alsa'){if(!this.overlayAlsa)this.overlayAlsa=new AlsaOutput(this.overlayRoute,Object.assign({},this.options,{route:this.overlayRoute,overlay:true}));return this.overlayAlsa;}
  if(!this.overlayFifo)this.overlayFifo=new MixedOutput(this.overlayRoute,this.options);return this.overlayFifo;
 }
 set(r,owner){
  if(r.volume===0||mix.get(this.s,this.options).beeper===0){
   this.clear(owner);
   return history.muted(this.s,'beeper');
  }
  if(this.s.audioOverlay&&this.s.fileFallback)throw Error('Live beeper unavailable in M4A mode');
  return this.current.set(r,owner);
 }
 speak(file,volume,permit){
  const levels=mix.get(this.s,this.options);
  // A muted request is acknowledged, not retried as a playback failure.
  if(volume===0||levels.voice===0)return Promise.resolve(history.muted(this.s,'voice'));
  const out=this.current,run=()=>out.speak(file,volume,permit);
  return !out.musicDuckWrapped&&this.s.musicDucker&&volume>0?this.s.musicDucker.withVoice(permit,run,600,levels):run();
 }
 clear(owner){[...Object.keys(this.profiles).map(k=>this.profiles[k]),this.pulse,this.pulseClean,this.pulsePro,this.pulseDsp,this.stableConverter,this.alsa,this.converter,this.fifo,this.overlayAlsa,this.overlayConverter,this.overlayFifo].filter(Boolean).forEach(m=>m.clear(owner));}
 async releaseIdle(){for(const pulse of [this.pulse,this.pulseClean,this.pulsePro,this.pulseDsp])if(pulse&&pulse.running){await pulse.finishSession();if(this.s.lastError)throw Error(this.s.lastError);}if(this.pulsePro)await this.pulsePro.cool();if(this.pulseDsp){this.pulseDsp.activity.stop();await this.pulseDsp.cool();}for(const k of Object.keys(this.profiles)){const out=this.profiles[k];if(out.running){if(isWav(k))throw Error('Audio busy; wait for WAV playback');if(out.pending())throw Error('Audio busy; wait for voice and beeper');await out.finishSession();if(out.s.lastError)throw Error(out.s.lastError);}}}
 async close(){await Promise.all([...Object.keys(this.profiles).map(k=>this.profiles[k]),this.pulse,this.pulseClean,this.pulsePro,this.pulseDsp,this.stableConverter,this.alsa,this.converter,this.fifo,this.overlayAlsa,this.overlayConverter,this.overlayFifo].filter(Boolean).map(m=>m.close()));}
}
module.exports={AudioOutput};
