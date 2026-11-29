"use strict";

const resolver = require("./pool-resolver");

const POOL_TYPES = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const POOL_CONCURRENCY = 3;
const VERIFICATION_PROBE_PAGES = 8;

function elapsed(start) {
  return Date.now() - start;
}

// The anchor is a sequence of complete timestamp groups, in API order.
// A group split over two pages is not eligible until its older boundary is seen.
function anchorGroup(records) {
  const time = resolver.timestamp(records[0]);
  return {time, keys:records.map(record => resolver.recordIdentity(record))};
}

function sameGroup(a,b) {
  return a.time === b.time && a.keys.length === b.keys.length &&
    a.keys.every((key,index)=>key===b.keys[index]);
}

function overlaps(groups,anchor) {
  if (!Array.isArray(anchor) || anchor.length < 2 || !groups.length) return false;
  const start = groups.length - anchor.length;
  return start >= 0 && anchor.every((group,index)=>sameGroup(group,groups[start+index]));
}

function makeAnchor(groups) {
  const head = [];
  let count = 0;
  for (const group of groups) {
    head.push(group);
    count += group.keys.length;
    if (head.length >= 2 && count >= 20) break;
  }
  return head.length >= 2 ? head : [];
}

function validateAnchor(anchor, stored, server) {
  if (!Array.isArray(anchor) || anchor.length < 2 ||
      !anchor.every(group=>group && Number.isFinite(group.time) && Array.isArray(group.keys))) return false;
  const times = new Set(anchor.map(group=>group.time));
  const groups = new Map();
  for (const record of stored) {
    if (record.manual || !times.has(resolver.timestamp(record))) continue;
    const time=resolver.timestamp(record);
    if (!groups.has(time)) groups.set(time,[]);
    groups.get(time).push(resolver.recordIdentity(record,server));
  }
  return anchor.every(group=>{
    const keys=groups.get(group.time);
    return keys && JSON.stringify([...keys].sort())===JSON.stringify([...group.keys].sort());
  });
}

function isVerificationAnchor(anchor) {
  return Array.isArray(anchor) && anchor.length>=2 &&
    anchor.every(group=>group && Number.isFinite(group.time) && Array.isArray(group.keys)) &&
    anchor.reduce((count,group)=>count+group.keys.length,0)>=20;
}

function errorMessage(error,signal) {
  if (signal?.aborted) return "已取消同步";
  if (error?.name==="TimeoutError" || error?.name==="AbortError") return "連線逾時，請稍後重試";
  return error?.message || "同步失敗";
}

function syncError(kind, message) {
  const error = new Error(message);
  error.kind = kind;
  return error;
}

async function fetchPage({fetchImpl,url,token,poolType,next,signal,timeoutMs}) {
  const body=new URLSearchParams({type_id:String(poolType)});
  if(next) body.set("next",next);
  const requestSignal=signal ? AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  let response;
  try {
    response=await fetchImpl(url,{
      method:"POST", headers:{"Content-Type":"application/x-www-form-urlencoded","Authorization":token},
      body:body.toString(),signal:requestSignal,redirect:"error"
    });
  } catch(error) {
    if (signal?.aborted) throw new Error("已取消同步");
    if (requestSignal.aborted) throw new Error("連線逾時，請稍後重試");
    throw new Error("無法連線至抽卡紀錄服務");
  }
  if (!response.ok) {
    if ([401,403].includes(response.status)) {
      throw syncError("authorization", "同步授權已過期或無效，請至「同步設定」更新授權憑證");
    }
    if (response.status===429) {
      throw syncError("rate-limit", "服務暫時限制請求，請稍後再同步");
    }
    throw new Error(`服務回應 HTTP ${response.status}`);
  }
  let json;
  try {json=await response.json();}
  catch(error){throw new Error(requestSignal.aborted ? errorMessage(requestSignal.reason,signal) : "服務回應格式錯誤");}
  if ([1,"1"].includes(json?.code)) {
    throw syncError("authorization", "授權驗證失敗（可能已過期），請至「同步設定」更新授權憑證");
  }
  if (!json || ![0,"0"].includes(json.code)) throw new Error(`抽卡服務回傳錯誤（Code ${Number.isInteger(Number(json?.code))?Number(json.code):"unknown"}）`);
  const data=json.data;
  const list=data?.list ?? data?.record_list ?? data?.RecordList;
  // Some empty responses omit the list. Accept only an explicitly empty
  // data object without a continuation cursor.
  const cursor=data?.next ?? data?.Next ?? "";
  if (!data || typeof data!=="object" || Array.isArray(data) ||
      (!Array.isArray(list) && !(list==null && !cursor &&
        Object.keys(data).every(k=>["next","Next","list","record_list","RecordList"].includes(k))))) {
    throw new Error("抽卡紀錄資料格式錯誤");
  }
  if (cursor!=null && !["string","number"].includes(typeof cursor)) throw new Error("分頁游標格式錯誤");
  return {list:list??[],next:cursor ? String(cursor) : ""};
}

async function fetchPool({fetchImpl=fetch,url,token,poolType,normalize,anchor=[],signal,
  timeoutMs=25000,onProgress=()=>{},onRequest=()=>{},pageCache=null,
  verificationOnly=false,probeBudget=VERIFICATION_PROBE_PAGES}) {
  if(verificationOnly && !isVerificationAnchor(anchor)) throw new Error("缺少可靠的帳號驗證基準");
  const started=Date.now();
  const records=[],groups=[],seenCursors=new Set(),duplicates=new Map();
  let pending=[],next="",pages=0,networkMs=0,normalizeMs=0,ordered=true,matched=false;
  let lastTime=null,verificationStop=null,reusedPages=0;
  const publishGroup=()=>{
    if (!pending.length) return;
    const group=anchorGroup(pending);
    groups.push(group);
    pending=[];
    if (ordered && overlaps(groups,anchor)) matched=true;
  };
  do {
    if (signal?.aborted) throw new Error("已取消同步");
    if (seenCursors.has(next)) throw new Error("分頁游標重複，已停止本次卡池同步");
    seenCursors.add(next);
    let page=pageCache?.get(next);
    if(page) {
      reusedPages++;
    } else {
      const requestStart=Date.now();
      try {
        page=await fetchPage({fetchImpl,url,token,poolType,next,signal,timeoutMs});
        pageCache?.set(next,page);
      } finally {
        const duration=elapsed(requestStart);
        networkMs+=duration;
        onRequest(duration);
      }
    }
    if(!page.list.length && page.next) throw new Error("分頁資料為空，無法確認同步完整性");
    const convertStart=Date.now();
    for (let index=0;index<page.list.length;index++) {
      const remote=page.list[index];
      const item=remote?.item_id??remote?.item;
      const time=resolver.timestamp({rawTimestamp:remote?.gacha_timestamp??remote?.timestamp??remote?.time});
      if (!["string","number"].includes(typeof item) || String(item)==="" ||
          !["string","number"].includes(typeof remote?.pool_id) || String(remote.pool_id)==="" || time===null) {
        throw new Error("抽卡紀錄缺少有效日期或識別資料");
      }
      if (lastTime!==null && time>lastTime) ordered=false;
      if (pending.length && time!==lastTime) {
        publishGroup();
        if (matched) break; // Do not include the next, possibly incomplete group.
      }
      lastTime=time;
      const key=JSON.stringify([String(remote.pool_id),String(item),time]);
      const drawIndex=duplicates.get(key)||0;
      duplicates.set(key,drawIndex+1);
      const record=normalize({...remote,pageOrder:pages,pageIndex:index,nextKey:next||"first",drawIndex},poolType);
      record.syncOrder=pending.length;
      pending.push(record);
      records.push(record);
    }
    normalizeMs+=elapsed(convertStart);
    pages++;
    onProgress({poolType,pages,count:records.length,elapsedMs:elapsed(started)});
    if(matched) break;
    next=page.next;
    if(!next) publishGroup();
    // Verification may stop without proving overlap. These incomplete results
    // are only evidence; their buffered pages can be replayed after confirmation.
    if(verificationOnly && !matched && next) {
      if(!ordered) verificationStop="unordered";
      else if(lastTime<anchor.at(-1).time) verificationStop="passed-boundary";
      else if(probeBudget>0 && pages>=probeBudget) verificationStop="probe-budget";
      if(verificationStop) break;
    }
  } while(next);
  // A response with inconsistent order is retained in a complete sync, but
  // cannot establish a verified incremental boundary.
  if(!ordered) {
    for(const record of records) delete record.syncOrder;
  }
  return {poolType,records,count:records.length,pages,networkMs,normalizeMs,reusedPages,
    elapsedMs:elapsed(started),mode:matched?"quick":"full",verificationStop,ordered,
    anchor:ordered?makeAnchor(groups):[]};
}

module.exports={POOL_TYPES,POOL_CONCURRENCY,VERIFICATION_PROBE_PAGES,fetchPool,validateAnchor,isVerificationAnchor,errorMessage};
