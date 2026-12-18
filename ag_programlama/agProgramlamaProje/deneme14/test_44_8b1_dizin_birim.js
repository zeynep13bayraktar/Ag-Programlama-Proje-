"use strict";
const assert=require("node:assert/strict");const crypto=require("node:crypto");
const {kullaniciDiziniOlustur}=require("./kullanici_dizini_44_8b1");
const id=()=>crypto.randomUUID(),a=id(),b=id(),c=id(),d=id(),u=id();
const rows=[
 {user_id:a,username:"zeynep",public_key_pem:"PEM_A",is_online:1},
 {user_id:b,username:"merve",public_key_pem:"PEM_B",is_online:0},
 {user_id:c,username:"fatima",public_key_pem:"PEM_C",is_online:1},
 {user_id:d,username:"anahtarsiz",public_key_pem:null,is_online:0},
];
const blocks=new Set();const db={tumKullanicilariGetir:()=>rows,
 kullaniciGetirById:x=>rows.find(r=>r.user_id===x),engelliMi:(x,y)=>blocks.has(x+":"+y)};
const api=kullaniciDiziniOlustur(db),kimlik={userId:a,username:"zeynep"};
function run(p){return api.islemYap({...p,requestId:u},kimlik)}
function check(cond,name){assert.ok(cond,name);console.log("[OK] "+name)}
check(api.islemYap({type:"list_users"},null).code==="NOT_AUTHENTICATED","Oturum olmadan izin yok");
const list=run({type:"list_users"});
check(list.type==="success"&&list.code==="USER_LIST_OK"&&list.action==="list_users"&&list.requestId===u,"Flutter success zarfı");
check(list.data.users.length===3 && !list.data.users.some(x=>x.userId===a),"Kendi hesabi liste disi");
check(list.data.users.find(x=>x.userId===b).isOnline===false,"Offline gorunur");
check(list.data.users.find(x=>x.userId===b).publicKey==="PEM_B","Açik anahtar dizinde");
check(list.data.users.find(x=>x.userId===d).publicKey===null,"Eksik acik anahtar null");
const keys=run({type:"get_public_keys",userIds:[b,b,c]});
check(keys.type==="success"&&keys.code==="PUBLIC_KEYS_OK"&&keys.data.users.length===2,"Tekrarlanan UUID tek doner");
check(keys.data.users.every(x=>!('email' in x)&&!('password' in x)&&!('privateKey' in x)),"Gizli alan yok");
check(run({type:"get_public_keys",userIds:["kotu"]}).code==="INVALID_USER_IDS","Gecersiz UUID engeli");
check(run({type:"get_public_keys",userIds:Array.from({length:51},id)}).code==="INVALID_USER_IDS","50 UUID siniri");
check(run({type:"get_public_keys",userIds:[d,u]}).data.missingUserIds.length===2,"Eksik anahtar ve kullanici");
blocks.add("zeynep:fatima");
check(!run({type:"list_users"}).data.users.some(x=>x.userId===c) && run({type:"get_public_keys",userIds:[c]}).data.users.length===0,"Engel liste ve anahtar erisimini kapatir");
blocks.clear();blocks.add("fatima:zeynep");
check(!run({type:"list_users"}).data.users.some(x=>x.userId===c),"Ters yonde engel korunur");
blocks.clear();
check(run({type:"get_public_keys",userIds:[c]}).data.users.length===1,"Engel kaldirildi");
console.log("\n44.8B/1 DIZIN BIRIM TESTI: BASARILI (14/14)");
