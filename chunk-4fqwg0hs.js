function z(o,t=!1){let n=o;for(let r in n){if(n[r]===void 0)delete n[r];if(!t)continue;let e=n[r];if(i(e)){z(e,t);continue}if(Array.isArray(e)){for(let f of e)if(i(f))z(f,t)}}return o}function i(o){if(typeof o!=="object"||o===null)return!1;let t=Object.getPrototypeOf(o);return t===null||t===Object.prototype||Object.getPrototypeOf(t)===null}
export{z};
