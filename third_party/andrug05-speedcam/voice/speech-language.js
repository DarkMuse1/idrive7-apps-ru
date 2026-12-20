'use strict';
// A test may wait for a route or start the beeper before speech. Resolve the
// recording using the language of that request, never a later socket message.
function file(name,language){
 if(typeof name!=='string'||(language!=='en'&&language!=='de')||/^(en-|de-|beeper[.-])/.test(name))return name;
 return language+'-'+name;
}
module.exports={file};
