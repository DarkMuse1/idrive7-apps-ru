'use strict';
let language='ru';
function set(value){if(value==='ru'||value==='en'||value==='de')language=value;}
function file(name){return language!=='ru'&&!/^(en|de|beeper)-/.test(name)?language+'-'+name:name;}
module.exports={set,file,get:()=>language};
