// Allocate in integer cents. Assign residual cents by largest remainder.
function share(total,weights){
 const sum=weights.reduce((a,b)=>a+BigInt(b),0n);
 if(sum===0n)return total===0?weights.map(()=>0):null;
 const n=BigInt(total),parts=weights.map((w,i)=>({i,q:Number(n*BigInt(w)/sum),r:n*BigInt(w)%sum}));
 let remainder=total-parts.reduce((a,b)=>a+b.q,0);
 for(const x of [...parts].sort((a,b)=>a.r===b.r?a.i-b.i:a.r>b.r?-1:1))if(remainder>0){x.q++;remainder--}
 return parts.map(x=>x.q);
}
function allocation(products,packaging,expenses,actual,estimated){
 if(!products.every(p=>Number.isSafeInteger(p.lineTotal)&&p.lineTotal>=0)||!Number.isSafeInteger(packaging)||packaging<0||!Number.isSafeInteger(expenses)||expenses<0)return null;
 // Customer-paid packaging is revenue, added before allocating platform expenses.
 const packingIncome=share(packaging,products.map(p=>p.lineTotal));if(!packingIncome)return null;
 const grossIncome=products.map((p,i)=>p.lineTotal+packingIncome[i]),total=grossIncome.reduce((a,b)=>a+b,0)-expenses;
 // If actual settlement is present, estimated figures must never replace it.
 const basis=actual!==null?(total===actual?'actual':null):(estimated!==null&&total===estimated?'estimated':null);
 if(!basis||total<0)return null;
 const spending=share(expenses,grossIncome);if(!spending)return null;
 return products.map((p,i)=>({basis,listed:p.lineTotal,packing:packingIncome[i],expense:spending[i],net:grossIncome[i]-spending[i]}));
}
module.exports={allocation,share};
