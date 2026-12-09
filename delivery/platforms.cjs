const platforms=[
 {id:'meituan',name:'美团外卖',home:'https://waimaie.meituan.com/#/new_fe/business#/index',domains:['meituan.com','meituan.net']},
 {id:'taobao',name:'淘宝闪购',home:'https://melody.shop.ele.me/',domains:['ele.me','taobao.com','alipay.com','tmall.com']},
 {id:'jd',name:'京东外卖',home:'https://store.jddj.com/',domains:['jddj.com','jd.com','jingdong.com']}
];
function safeUrl(raw,platform){
 try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&platform.domains.some(d=>u.hostname===d||u.hostname.endsWith('.'+d))?u:null}catch{return null}
}
function safeOrigin(raw,platform){return safeUrl(raw,platform)?.origin||''}
module.exports={platforms,safeUrl,safeOrigin};
