/**
 * ============================================================================
 * JIRA LIVE OPERATIONS ANDON BOARD — GOOGLE APPS SCRIPT BACKEND (gas/Code.gs)
 * ============================================================================
 * Mirrors C:\PY\JiraAndonBoard\jira_sync.py with 100% rule parity:
 *   - Vietnam time (Asia/Ho_Chi_Minh, UTC+7) board date ranges
 *   - Auto-converted Europe/Oslo (CET/CEST) Jira JQL timestamps
 *   - Smart Fetch & Merge (fingerprint diff skips unchanged issues)
 *   - Scheduled 1-minute live delta sync (updated >= "-5m" for Main & IN subtasks)
 *   - 3 Core KPIs + 4 Bounded Status Buckets (Red / Yellow / Green / Blue)
 *   - Closed Without Reply sub-tab (excluded from SLA stats, logged for review)
 *   - Photo-only Fixing Speed (Jira Basic+HDR+Credit when closed; QS photo est when open)
 *   - LockService concurrency protection for multi-user teams
 *
 * REQUIRED SCRIPT PROPERTIES (Project Settings -> Script Properties):
 *   JIRA_BASE_URL   = https://kolbiss.jira.com
 *   JIRA_EMAIL      = lanhoang0802@gmail.com
 *   JIRA_API_TOKEN  = <your Jira API token>
 *   SPREADSHEET_ID  = 1YMMCCF4CUniIRaE_1fO5x8zHI3heoX6EbMF6WYRpLOM
 * ============================================================================
 */

var DEFAULT_SPREADSHEET_ID = '1YMMCCF4CUniIRaE_1fO5x8zHI3heoX6EbMF6WYRpLOM';
var DEFAULT_ARCHIVE_2026_ID = '1rRQxAMxdWvVwjboeRf2pLj9JUtcEHP00KM58OHYL8iw';
var ARCHIVE_BUFFER_MONTHS = 2;           // Always keep at least 2 newest months in live Andon_Issues
var ARCHIVE_TRIGGER_MONTHS = 4;          // When live Andon_Issues reaches 4 months, move oldest 2 to Archive on final days of 4th month
var SHEET_ISSUES = 'Andon_Issues';
var SHEET_RECENT = 'Andon_Recent'; // Hot 3-day window for instant Daily loads (no 1800-row scan!)
var SHEET_META = 'Andon_Meta';
var SHEET_QUOTA_LOG = 'Andon_Quota_Log'; // Daily quota & traffic telemetry (1 row/day)
var SHEET_EVENT_LOG = 'Andon_Event_Log'; // Detailed event log: Fetch&Merge, slow runs, lock collisions, errors
var SHEET_FIELD_CATALOG = 'Andon_Field_Catalog'; // Auto-synced Jira field ID -> friendly name dictionary
var SHEET_NO_ACTION = 'Andon_No_Action'; // Persistent archive/exclusion overrides from right-click "No Action"
var RECENT_WINDOW_DAYS = 4;              // 3+ full days buffer across VN/Oslo timezones
var DELTA_LOOKBACK_MIN = 7;              // 7-minute Jira lookback on 5-minute sync (2m drift buffer)
var QUOTA_DAILY_LIMIT_SEC = 5400;        // 90 minutes/day Google Apps Script consumer trigger cap
var RUN_URLFETCH_COUNT = 0;              // Per-execution counter of UrlFetchApp calls to Jira
var _EXEC_SHEETS_CACHE = null;           // Per-execution memoized sheet handles (avoids 6x openById!)
var QUOTA_LOG_HEADERS = [
  'date_vn', 'trigger_runs', 'used_sec', 'used_min', 'remaining_min', 'pct_used',
  'max_run_sec', 'urlfetch_calls', 'web_hits', 'ram_cache_hits', 'sheet_reads',
  'merge_clicks', 'lock_busy', 'errors_count', 'last_run_sec', 'last_run_vn'
];
var EVENT_LOG_HEADERS = [
  'time_vn', 'event_type', 'duration_sec', 'urlfetch_calls', 'details', 'error'
];
var NO_ACTION_HEADERS = [
  'override_id', 'case_id', 'task_id', 'subtask_id', 'metric',
  'action_state', 'reason_note', 'client_tag', 'case_date_vn',
  'prev_bucket', 'prev_fmt', 'snippet', 'marked_at_utc', 'marked_at_vn'
];
var FIELD_CATALOG_HEADERS = [
  'field_id', 'field_name', 'custom', 'schema_type', 'schema_items', 'updated_vn'
];

var FIELD_CLIENT_TAG = 'customfield_10602';
var FIELD_ASSESSMENT = 'customfield_14300';
var FIELD_DEADLINE = 'customfield_10701';
var FIELD_LOCAL_STORAGE = 'customfield_11402';
var FIELD_LOCAL_STORAGE_IN = 'customfield_13400';
var FIELD_OUTPUT_BASIC = 'customfield_15652';
var FIELD_OUTPUT_HDR = 'customfield_15653';
var FIELD_OUTPUT_CREDIT = 'customfield_11502';
var FIELD_TIME_IN_STATUS = 'customfield_10300';
var FIELD_RESP_OPERATOR = 'customfield_10800';
var FIELD_TARGET_TIME = 'customfield_11300';
var FIELD_QC = 'customfield_14302';
var FIELD_PARTICIPANT = 'customfield_14600';
var FIELD_REJECT_NO = 'customfield_14900';
var FIELD_CPP = 'customfield_15300';
var FIELD_OPP = 'customfield_15301';
var FIELD_DELAYED_HOURS = 'customfield_15400';
var FIELD_CUST_GROUP_ALT = 'customfield_15663';
var FIELD_PHOTO_INPUT = 'customfield_15664';
var FIELD_COO_IN = 'customfield_15667';
var FIELD_COO_OUT = 'customfield_15668';
var FIELD_CREDITS = 'customfield_15678';
var FIELD_OUTPUT_PHOTO = 'customfield_15680';
var FIELD_ORDER_CREATED = 'customfield_15682';
var FIELD_EXT_REF_ID = 'customfield_15694';
var FIELD_LOCATION = 'customfield_15713';
var FIELD_CUST_GROUP = 'customfield_15714';
var FIELD_SERVICES = 'customfield_15715';
var FIELD_SERVICE_CAT = 'customfield_15716';
var FIELD_CLIENT_NAME = 'customfield_15717';
var FIELD_EPT = 'customfield_15721';
var FIELD_COMPANY = 'customfield_15722';

var SLA_CLIENT_REPLY_SEC = 1800; // 30m
var SLA_QS_TABLE_SEC = 600;      // 10m
var SLA_FIXING_SPEED_SEC = 420;  // 7m / output

var WARN_CLIENT_REPLY_SEC = Math.round(SLA_CLIENT_REPLY_SEC * 0.70); // 21m
var WARN_QS_TABLE_SEC = Math.round(SLA_QS_TABLE_SEC * 0.70);         // 7m
var WARN_FIXING_SPEED_SEC = 300;                                     // 5m/o

var CLIENT_NO_SUBTASK_CUTOFF_SEC = 1200; // 20m: if no assessment subtask created within 20m of unreplied comment -> No Reply
var NO_REPLY_RECHECK_SEC = 5400;         // 90m: re-check No Reply tasks 1x after 90m to ensure nothing was missed

// AI56 Unified Vietnam Time (UTC+7) Workflow & Deviation KPIs (v15)
var SLA_QC2_HANDOVER_SEC = 1800;       // Must enter QC2 >= 30m before Deadline
var WARN_QC2_HANDOVER_SEC = 3600;      // Open task with < 60m to Deadline -> At Risk
var SLA_QC2_CTRL_SEC = 1800;           // Quality Controller must finish QC < 30m
var WARN_QC2_CTRL_SEC = 1200;          // Live in QC2 20m-30m -> At Risk
var QC_SKIPPED_SEC_PER_PHOTO = 12.0;   // < 12.0s / photo active QC -> QC Skipped alert
var DEV_TARGET_PCT = 1.75;             // AI56 Deviation target <= 1.75%
var DEV_WARN_MAX_PCT = 3.0;            // > 3.0% Red, 1.76-3.0% Amber, <= 1.75% Green
var TEAM_PREFIX_LIST_ = [
  ['Earth-', 'Earth'], ['Fire-', 'Fire'], ['Light-', 'Light'], ['Metal-', 'Metal'],
  ['Stone-', 'Stone'], ['Water-', 'Water'], ['Wind-', 'Wind'], ['Wood-', 'Wood'],
  ['Sky-', 'Sky'], ['STT-', 'Stone'], ['ST-', 'Stone'], ['Wa-', 'Water'],
  ['Wi-', 'Wind'], ['Wo-', 'Wood'], ['SQARD-', 'SQARD'], ['PM-', 'PM'],
  ['E-', 'Earth'], ['F-', 'Fire'], ['L-', 'Light'], ['M-', 'Metal'], ['C-', 'Coordinator']
];
var EXCLUDED_DEV_LABELS_ = {
  communication: true, amendment: true, borderline: true,
  gnpa: true, styleassessment: true, 'style assessment': true
};
var TEAM_ROSTER_MAP_ = {"stt- nguyen anh tu (ryan) stl qs":"Stone","nguyen anh tu":"Stone","ryan":"Stone","tuna":"Stone","m- danh nghiem quy (peter) so-iii qs ph:5.0 fp:0.0 vi:90 pp:10":"Metal","danh nghiem quy":"Metal","peter":"Metal","quydn":"Metal","m- nguyen the tai (max) tl qs":"Metal","nguyen the tai":"Metal","max":"Metal","taint":"Metal","wi- le nguyen thanh quang (cy) osp-vi*qs":"Wind","le nguyen thanh quang":"Wind","cy":"Wind","quanglnt":"Wind","m- nguyen hoang thai (jacky) os-v qs sc/xo ph:4.5 fp:0.0 vi:120 pp:10.0":"Metal","nguyen hoang thai":"Metal","jacky":"Metal","thainh":"Metal","wa- luu hien quan (oslo) - sc/xo vo-iv qs ph:6 fp:i.t vi:090 pp:010 vs:i.t vr:i.t":"Water","luu hien quan":"Water","oslo":"Water","quanlh":"Water","wo- phung danh binh (ken) tl qs":"Wood","phung danh binh":"Wood","ken":"Wood","binhpd":"Wood","sky- tran thien loc (leo) tl qs":"Sky","tran thien loc":"Sky","leo":"Sky","loctt":"Sky","wo- nguyen phuong thao vy (ivy) os-v qs ph:5.0 fp:0.0 vi:100 pp:0.0":"Wood","nguyen phuong thao vy":"Wood","ivy":"Wood","vynpt":"Wood","wi- nguyen minh quan (justin) - atl":"Wind","nguyen minh quan":"Wind","justin":"Wind","quannm":"Wind","wo- nguyen hien tho (sun) ojs-iv qs ph:5.0 vi:60 pp:0.0":"Wood","nguyen hien tho":"Wood","sun":"Wood","thonh":"Wood","m- le cong duc (andre) sc/xo ojs-iv qs ph:5.0 fp:0.0 vi:0.0 pp:7.0":"Metal","le cong duc":"Metal","andre":"Metal","duclc":"Metal","m- chu van toan (luke) os-v fp:30":"Metal","chu van toan":"Metal","luke":"Metal","toancv":"Metal","f- le tran thanh mai (anita) ojs-iv qs":"Fire","le tran thanh mai":"Fire","anita":"Fire","mailtt":"Fire","wa- vu khuong duy (daniel) atl qs":"Water","vu khuong duy":"Water","daniel":"Water","duyvk":"Water","wi- tran le thai bao (bero) xo ojs-iv qs":"Wind","tran le thai bao":"Wind","bero":"Wind","baotlt":"Wind","e- nguyen dang khoa (toro) vo-iv ph:5  vi:090  pp:8.0":"Earth","nguyen dang khoa":"Earth","toro":"Earth","khoand":"Earth","stt- lu le yen (ashley) so-iii ph:0.0 fp:032 vi:0.0 pp:0.0":"Stone","lu le yen":"Stone","ashley":"Stone","yenll":"Stone","e- dang hoang phuong uyen (eve) vo-iv":"Earth","dang hoang phuong uyen":"Earth","eve":"Earth","uyendhp":"Earth","sky- nguyen xuan hieu osp-vi ph:0.0 fp:40 vi:0.0 pp:15.0":"Sky","nguyen xuan hieu osp vi":"Sky","vinxho":"Sky","m- nguyen ngoc bao chau (jane) ojs-iv ph:6.5 fp:0.0 vi:0.0 pp:7.0":"Metal","nguyen ngoc bao chau":"Metal","jane":"Metal","chaunnb":"Metal","wa- doan the bao (kai) - xo ojs-iv  ph:5.0 fp:0.0 vi:0.0 pp:0.0":"Water","doan the bao":"Water","kai":"Water","baodt":"Water","e- nguyen minh duc (finn)  tl qs":"Earth","nguyen minh duc":"Earth","finn":"Earth","ducnm":"Earth","wo- nguyen chi thang  ojs-iv ph:4 fp:0.0 vi:0.0 pp:7.0":"Wood","nguyen chi thang ojs iv":"Wood","ivncto":"Wood","l- huynh kim thanh (jason) tl qs":"Light","huynh kim thanh":"Light","jason":"Light","thanhhk":"Light","wi- truong anh tuan (haku) so-iii ph:6.1 fp:0.0 vi:0.0 pp:17.0":"Wind","truong anh tuan":"Wind","haku":"Wind","tuanta":"Wind","wi-tran xuan vinh (brian) ojs-iv - sc/xo ph14 fp00 vi00 pp00":"Wind","tran xuan vinh":"Wind","brian":"Wind","vinhtx":"Wind","f- chau thi kim lien (lily) os-v qs xo":"Fire","chau thi kim lien":"Fire","lily":"Fire","lienctk":"Fire","m- vo huynh ngoc (yuu) so-iii ph":"Metal","vo huynh ngoc":"Metal","yuu":"Metal","ngocvh":"Metal","sky- diep tuyen tuyen (mint) ojs-iv qs ph:6 vi:90":"Sky","diep tuyen tuyen":"Sky","mint":"Sky","tuyendt":"Sky","stt- dinh viet ngan (dakota) ojs-iv qs:i.t ph:4.5 fp:00 vi:0.0 pp:0.0":"Stone","dinh viet ngan":"Stone","dakota":"Stone","ngandv":"Stone","wa- tong van thinh (brad) - xo ojs-iv qs ph:4.5 fp:0.0 vi:90 pp:0.0":"Water","tong van thinh":"Water","brad":"Water","thinhtv":"Water","l- nguyen quang ninh (noice) op-ii ph:5.5  pp:30.0":"Light","nguyen quang ninh":"Light","noice":"Light","ninhnq":"Light","e- tong minh tri (tir) os-v qs - sc/xo ph:5.1 fp:0.0 vi:60 pp:15.0":"Earth","tong minh tri":"Earth","tir":"Earth","tritm":"Earth","e- pham khong tu (tinn) qs-v sc/xo":"Earth","pham khong tu":"Earth","tinn":"Earth","tupk":"Earth","m- tran thi thuy vy (iris) so-iii qs ph:4.5 fp:72.0":"Metal","tran thi thuy vy":"Metal","iris":"Metal","vyttt":"Metal","f- pham hoang minh quan (wan) atl qs":"Fire","pham hoang minh quan":"Fire","wan":"Fire","quanphm":"Fire","wi- tran minh khoi (ocean) jo-i ph:9.0 fp:0.0 vi:0.0 pp:0.0":"Wind","tran minh khoi":"Wind","ocean":"Wind","khoitm":"Wind","wi- nguyen tan loi ( loli ) xo so-iii ph:60 fp:0.0 vi:0.0 pp:0.0":"Wind","nguyen tan loi":"Wind","loli":"Wind","loint":"Wind","e- nguyen quoc doan (mervyn) os-v qs - xo":"Earth","nguyen quoc doan":"Earth","mervyn":"Earth","doannq":"Earth","e- diep cam hoa (johnny) so-iii ph:5.6 fp:0.0 vi:0.0 pp:15.0":"Earth","diep cam hoa":"Earth","johnny":"Earth","hoadc":"Earth","f- nguyen nhut hao (shen) xo ojs-iv qs":"Fire","nguyen nhut hao":"Fire","shen":"Fire","haonn":"Fire","f- trinh truong hai (alex) ojs-iv":"Fire","trinh truong hai":"Fire","alex":"Fire","haitt":"Fire","m- trinh kim ngoc (mon) - sc/xo ojs-iv qs ph:5.0":"Metal","trinh kim ngoc":"Metal","mon":"Metal","ngoctk":"Metal","wi- le ha my (finch) ojs-iv qs xo/sc":"Wind","le ha my":"Wind","finch":"Wind","mylh":"Wind","wi- phan le thien an (gray) so-iii ph:12.0 fp:0.0 vi:0.0 pp:0.0":"Wind","phan le thien an":"Wind","gray":"Wind","anplt":"Wind","wi- nguyen tuan huy (henry) so-iii ph:012 fp:0.0 vi:0.0 pp:0.0":"Wind","nguyen tuan huy":"Wind","henry":"Wind","huynt":"Wind","sky- nguyen van truong (felix) so-iii ph:6 vi:60.0 pp:20.0":"Sky","nguyen van truong":"Sky","felix":"Sky","truongnv":"Sky","wi- vo thanh nhan (jo) jo-i.t ph:i.t fp:0.0 vi:0.0 pp:0.0":"Wind","vo thanh nhan":"Wind","jo":"Wind","nhanvt":"Wind","wo- nguyen minh tu (noel) - xo ojs iv qs ph:4.0 vi:i.t":"Wood","nguyen minh tu":"Wood","noel":"Wood","tunm":"Wood","wi- bui kien thuc (nick) ojs-iv qs xo ph60 fp00 vi00 pp0.0":"Wind","bui kien thuc":"Wind","nick":"Wind","thucbk":"Wind","wa- duong dai phi (fox)- xo so-iii ph:6 fp:0.0 vi:0.0 pp:0.0":"Water","duong dai phi":"Water","fox":"Water","phidd":"Water","f- tran hoang dat (kelbin) so-iii":"Fire","tran hoang dat":"Fire","kelbin":"Fire","datth":"Fire","wo- vo ngoc quan (kayn) xo ojs-iv qs ph:4.0 vi:90 pp:8.0 vr:120":"Wood","vo ngoc quan":"Wood","kayn":"Wood","quanvn":"Wood","l- tran le thanh xuan (kieran) - xo/sc so-iii qs  ph:4.2 i.t pp:0.0":"Light","tran le thanh xuan":"Light","kieran":"Light","xuantlt":"Light","e- tran quang huy (adam tran) xo so-iii qs":"Earth","tran quang huy":"Earth","adam tran":"Earth","huytq":"Earth","wa- tran vinh (rocky) so-iii ph:5.0 fp:0.0 vi:0.0 pp:0.0":"Water","tran vinh":"Water","rocky":"Water","vinht":"Water","wa- nguyen tan nam (basil) so-iii ph:4.6 fp:i.t vi:090 pp:i.t":"Water","nguyen tan nam":"Water","basil":"Water","namnt":"Water","m- nguyen van thiep (low) so-iii qs ph:4.5 fp:0.0 vi:0.0 pp:0.0":"Metal","nguyen van thiep":"Metal","low":"Metal","thiepnv":"Metal","f- dinh thiem thuan (ben ) so-iii":"Fire","dinh thiem thuan":"Fire","ben":"Fire","thuandt":"Fire","wo- nguyen kim hoang nhi so-iii ph:4.3 fp:0.0 vi:0.0 pp:0.0":"Wood","nguyen kim hoang nhi":"Wood","nhinkh":"Wood","f- hang quoc tu (han) so-iii":"Fire","hang quoc tu":"Fire","han":"Fire","tuhq":"Fire","wo- tran thi tuong van (yun) xo so-iii ph:5.0 fp:0.0 vi:090 pp:0.0":"Wood","tran thi tuong van":"Wood","yun":"Wood","vanttt":"Wood","wo- ly chi vinh (zyn) so-iii ph:4.3 pp:8.0":"Wood","ly chi vinh":"Wood","zyn":"Wood","vinhlc":"Wood","m- ma thi nguyet (moon) so-iii ph:5.9 fp:0.0 vi:0.0 pp:0.0":"Metal","ma thi nguyet":"Metal","moon":"Metal","nguyetmt":"Metal","stt- nguyen thanh hoang (aaron) xo so-iii":"Stone","nguyen thanh hoang":"Stone","aaron":"Stone","hoangnt":"Stone","f- tran thi ngoc quynh (jp) so-iii ph:5.0 fp:0.0 vi:0.0 pp:20.0":"Fire","tran thi ngoc quynh":"Fire","jp":"Fire","quynhttn":"Fire","e- hoang xuan long (logan) so-iii":"Earth","hoang xuan long":"Earth","logan":"Earth","longhx":"Earth","wi- nguyen hoang minh (mike) op-ii fp:30":"Wind","nguyen hoang minh":"Wind","mike":"Wind","minhnh":"Wind","f- le anh kiet (kimon) op-ii":"Fire","le anh kiet":"Fire","kimon":"Fire","kietla":"Fire","e- le khang (bean) op-ii fp:30":"Earth","le khang":"Earth","bean":"Earth","khangl":"Earth","wo- bui dinh triet (boi) op-ii ph:4.6 vi:0.0":"Wood","bui dinh triet":"Wood","boi":"Wood","trietbd":"Wood","m- tran thuy lam (lacie) xo op-ii ph:6.3":"Metal","tran thuy lam":"Metal","lacie":"Metal","lamtt":"Metal","e- tran dinh tai (luther) op-ii- ph: 5.0  vi: 90":"Earth","tran dinh tai":"Earth","luther":"Earth","taitd":"Earth","l- tran thi nhat linh (chloe) - op-ii ph:7.2 pp:20.0":"Light","tran thi nhat linh":"Light","chloe":"Light","linhttn":"Light","wi- tran hoang long (august) jo-i.t":"Wind","tran hoang long":"Wind","august":"Wind","longth":"Wind","wo- hong my linh (layla) op-ii ph: 6.4":"Wood","hong my linh":"Wood","layla":"Wood","linhhm":"Wood","m- truong minh phuong (anist) jo-i.t":"Metal","truong minh phuong":"Metal","anist":"Metal","phuongtm":"Metal","m- pham dinh huu (som) jo-i ph:6.0":"Metal","pham dinh huu":"Metal","som":"Metal","huupd":"Metal","wo- tran nguyen gia huy (hiro) jo-i ph:7.7 fp:0 pp:0":"Wood","tran nguyen gia huy":"Wood","hiro":"Wood","huytng":"Wood","wo- ton thi anh truc (tracy) jo-i ph:0.0 fp:040 vi:0.0 pp:0.0 vs:00 vr:00":"Wood","ton thi anh truc":"Wood","tracy":"Wood","tructta":"Wood","m- vo thi ai nhu (kim) jo-i.t":"Metal","vo thi ai nhu":"Metal","kim":"Metal","nhuvta":"Metal","m- nguyen thi huynh nhu (ali) jo-i":"Metal","nguyen thi huynh nhu":"Metal","ali":"Metal","nhunth":"Metal","e- nguyen ngoc hai (hejay) jo-i ph:15":"Earth","nguyen ngoc hai":"Earth","hejay":"Earth","hainn":"Earth","wo- nguyen chau huyen mai (bebe) jo-i ph:12.5":"Wood","nguyen chau huyen mai":"Wood","bebe":"Wood","mainch":"Wood","e- du hoang minh thu (nemo) jo-i ph: 7":"Earth","du hoang minh thu":"Earth","nemo":"Earth","thudhm":"Earth","wi- dang thi hao ( lee) jo-i ph:12.0":"Wind","dang thi hao":"Wind","lee":"Wind","haodt":"Wind","l- duong thi phuong trang (kay) jo-i ph: 13":"Light","duong thi phuong trang":"Light","kay":"Light","trangdtp":"Light","l- vo le thanh nhi (paco) jo-i ph:13.0":"Light","vo le thanh nhi":"Light","paco":"Light","nhivlt":"Light","l- nguyen thi cam tien (tinkerbell) jo-i ph:10":"Light","nguyen thi cam tien":"Sky","tinkerbell":"Light","tienntc":"Sky","f- tran nhat minh (mickey) jo-i":"Fire","tran nhat minh":"Fire","mickey":"Fire","minhtn":"Fire","l- dang anh nhat (david)":"Light","dang anh nhat":"Light","david":"Light","nhatda":"Light","l- ha thanh viet (vincent) jo-i ph:10.0":"Light","ha thanh viet":"Light","vincent":"Light","vietht":"Light","wa- nguyen hoang huy (henness) jo-i ph:5.5 fp:i.t vi:i.t pp:i.t":"Water","nguyen hoang huy":"Water","henness":"Water","huynh":"Water","f- phan duc loc (lucas) jo-i":"Fire","phan duc loc":"Fire","lucas":"Fire","locpd":"Fire","wa- tran thanh tung (persie) jo-i fp:35 vs:180 vr:i.t":"Water","tran thanh tung":"Water","persie":"Water","tungtt":"Water","sky- nguyen thi cam tien (tini) ph:14.3":"Sky","tini":"Sky","sky- lam tuong khai (akai) jo ph:9.1":"Sky","lam tuong khai":"Sky","akai":"Sky","khailt":"Sky","sky- nguyen thanh an (ann) jo ph:12.6":"Sky","nguyen thanh an":"Sky","ann":"Sky","annt":"Sky","sky- pham huy hoang (gunn) ph:10":"Sky","pham huy hoang":"Sky","gunn":"Sky","hoangph":"Sky","stt- phan thi thanh van (vanessa) jo-i ph 10":"Stone","phan thi thanh van":"Stone","vanessa":"Stone","vanptt":"Stone","stt- nguyen trong hieu (scosy) jo-i ph 15":"Stone","nguyen trong hieu":"Stone","scosy":"Stone","hieunt":"Stone","stt- ho thi anh nguyet ( aylen ) jo-i ph 15":"Stone","ho thi anh nguyet":"Stone","aylen":"Stone","nguyethta":"Stone","stt- vo minh hieu (liam) jo-i ph 15":"Stone","vo minh hieu":"Stone","liam":"Stone","hieuvm":"Stone","sky- nguyen chi thong (athur) jo ph:13":"Sky","nguyen chi thong":"Sky","athur":"Sky","thongnc":"Sky","sky- vuong hai tran (irene) jo ph:10":"Sky","vuong hai tran":"Sky","irene":"Sky","tranvh":"Sky","sky- tran quyet chien ( diro ) ph:10.2":"Sky","tran quyet chien":"Sky","diro":"Sky","chientq":"Sky","e- nguyen thanh dat (kine)":"Earth","nguyen thanh dat":"Earth","kine":"Earth","datnt":"Earth","wa- nguyen ha my (kitty)jo-i ph:9.5 pp:i.t":"Water","nguyen ha my":"Water","kitty":"Water","mynh":"Water","wa- tran phuong nhi (kyra) jo-i ph:6.2 pp:i.t":"Water","tran phuong nhi":"Water","kyra":"Water","nhitp":"Water","m- nguyen huynh manh lam (kevin) jo-i ph:i.t":"Metal","nguyen huynh manh lam":"Metal","kevin":"Metal","lamnhm":"Metal","wo- ngo phuoc minh tam (sam) jo-i ph:16":"Wood","ngo phuoc minh tam":"Wood","sam":"Wood","tamnpm":"Wood","wi- nguyen thai son (vince)":"Wind","nguyen thai son":"Wind","vince":"Wind","sonnt":"Wind","l- bui cong phuoc ( destel )":"Light","bui cong phuoc":"Light","destel":"Light","phuocbc":"Light","l- nguyen thanh thanh (yund)":"Light","nguyen thanh thanh":"Light","yund":"Light","thanhnt":"Light","l - nguyen ngoc phuong khanh (kaia)":"Light","nguyen ngoc phuong khanh":"Light","kaia":"Light","khanhnnp":"Light","stt- nguyen huynh kim ngan (weeza)":"Stone","nguyen huynh kim ngan":"Stone","weeza":"Stone","ngannhk":"Stone","stt- phan thi kim yen (luna)":"Stone","phan thi kim yen":"Stone","luna":"Stone","yenptk":"Stone","stt- pham hoai nam (nate)":"Stone","pham hoai nam":"Stone","nate":"Stone","namph":"Stone","sky- nguyen hoang long (toma)":"Sky","nguyen hoang long":"Sky","toma":"Sky","longnh":"Sky","hoang tu (ego)":"PM","hoang tu":"PM"};

// Cols 1-23 are 100% backward-compatible with v1-v7; Cols 24-56 store ALL operational SOP fields + raw catch-all JSON!
var CORE_READ_COLS = 23;
var ISSUE_HEADERS = [
  // Core 1-23 (unchanged positions)
  'key', 'role', 'project', 'issuetype', 'summary', 'status', 'client_tag',
  'assessment_points', 'labels', 'assignee', 'created_utc', 'updated_utc',
  'resolved_utc', 'deadline', 'local_storage', 'output_basic', 'output_hdr',
  'output_credit', 'linked_keys_json', 'comments_json', 'history_json',
  'description', 'synced_utc',
  // Operational SOP columns 24-53
  'priority', 'resolution', 'reporter', 'responsible_operator', 'quality_controller',
  'participants', 'coo_inbound', 'coo_outbound', 'client_name', 'company',
  'location', 'customer_group', 'services', 'service_category', 'target_time',
  'duedate', 'order_created_at', 'timespent_sec', 'original_est_sec', 'remaining_est_sec',
  'ept_min', 'delayed_hours', 'reject_no', 'cpp', 'opp',
  'output_photo', 'photo_input', 'credits', 'time_in_status', 'external_ref_id',
  // Complete future-proof raw capture columns 54-56 (zero data loss for ANY Jira field!)
  'worklogs_json', 'attachments_json', 'all_fields_json'
];

var OPERATOR_NAME_RE = /(?:@(?:wa|wo|wi|m|l|f|e|stt|sky|sqard|qam|pm|ctl|c)\s*-|\b(?:tl\s*qs|stl\s*qs|atl\s*qs|sqard\s*-|qam\s*-|ojs-[ivx]+|so-[ivx]+|op-[ivx]+|vo-[ivx]+|os-[ivx]+)\b|^(?:wa|wo|wi|m|l|f|e|stt|sky)\s*-\s*[a-z])/i;
var NON_PHOTO_SERVICE_RE = /\b(?:virtual\s*staging|vs|3d[\s\-]*credit|2d|3d|floor\s*plan|site\s*plan|video|film|matterport|360|fp)\b/i;
var PHOTO_UNIT_QTY_RE = /(\d+(?:\.\d+)?)\s*(?:basic(?:s)?|hdr(?:s)?|photo(?:\s*credit)?(?:s)?|img(?:s)?|image(?:s)?|pic(?:s)?|dusk|twilight)/gi;

// ============================================================================
// WEB APP ENTRY POINT (GET — zero CORS preflight from GitHub Pages)
// ============================================================================
function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  var action = (params.action || 'andon').toLowerCase();
  try {
    if (action === 'health' || action === 'status') {
      try {
        var lmH = safeJson_(CacheService.getScriptCache().get('andon_live_meta'), null);
        if (lmH && lmH.last_sync_utc && lmH.quota) {
          return jsonOut_({
            ok: true,
            from_ram_cache: true,
            status: lmH.last_sync_status || 'Ready',
            last_sync_utc: lmH.last_sync_utc || null,
            error: lmH.last_error || null,
            quota: lmH.quota
          });
        }
      } catch (eH) {}
      var meta = readMetaMap_();
      return jsonOut_({
        ok: true,
        from_ram_cache: false,
        status: meta.last_sync_status || 'Ready',
        last_sync_utc: meta.last_sync_utc || null,
        error: meta.last_error || null,
        quota: readTodayQuotaSummary_(meta)
      });
    }

    if (action === 'merge' || action === 'sync') {
      bumpRamStat_('merge_clicks', 1);
      var modeM = (params.mode || 'daily').toLowerCase();
      var cdKey = 'merge_cd_' + modeM + '_' + (params.start || '') + '_' + (params.end || '');
      var cacheM = CacheService.getScriptCache();
      if (params.force !== '1' && cacheM.get(cdKey)) {
        return jsonOut_({
          ok: true,
          sync_result: {
            ok: true,
            cooldown: true,
            elapsed_sec: 0,
            fetched_main: 0,
            fetched_sub: 0,
            skipped_total: 0,
            message: 'Already synced within the last 20s — showing latest data.'
          }
        });
      }
      var resM = withSyncLock_(function() {
        if (params.force !== '1' && cacheM.get(cdKey)) {
          return { ok: true, cooldown: true, elapsed_sec: 0, fetched_main: 0, fetched_sub: 0, skipped_total: 0, message: 'Already synced within the last 20s.' };
        }
        var r = resolvePeriodDates_(modeM, params.start, params.end);
        var outM = fetchAndMergeRange_(r.start, r.end, params.force === '1');
        cacheM.put(cdKey, '1', 20);
        appendEventLog_('FETCH_MERGE', outM.elapsed_sec, RUN_URLFETCH_COUNT, modeM + ' [' + r.start + '..' + r.end + '] ' + outM.message, '');
        bumpRamStat_('urlfetch_calls', RUN_URLFETCH_COUNT);
        RUN_URLFETCH_COUNT = 0;
        return outM;
      });
      if (resM && resM.locked) {
        bumpRamStat_('lock_busy', 1);
        appendEventLog_('LOCK_BUSY', 0, 0, 'merge ' + modeM, resM.error || 'locked');
      }
      return jsonOut_({ ok: true, sync_result: resM });
    }

    if (action === 'delta') {
      var resD = withSyncLock_(function() {
        return syncRecentDelta_(DELTA_LOOKBACK_MIN);
      });
      return jsonOut_({ ok: true, sync_result: resD });
    }

    if (action === 'img') {
      return jsonOut_(fetchJiraImagePreview_(params.id || '', params.issue || '', params.file || ''));
    }

    if (action === 'dossier') {
      return jsonOut_(fetchTaskDossier_(params.key || '', params.date || ''));
    }

    if (action === 'noaction') {
      return jsonOut_(handleNoActionUpdate_(params));
    }

    // Default: action === 'andon' (Served from chunked RAM CacheService in ~0.1s for 100+ concurrent viewers!)
    var mode = (params.mode || 'daily').toLowerCase();
    // Web viewers read directly from Cloud Sheet / RAM cache; only Fetch & Merge or ?auto=1 queries Jira
    var autoFetch = params.auto === '1';
    var payload = getCachedAndonPayload_(mode, params.start, params.end, autoFetch);
    var statPatch = { web_hits: 1 };
    statPatch[payload.from_ram_cache ? 'ram_cache_hits' : 'sheet_reads'] = 1;
    bumpRamStatsBatch_(statPatch);
    return jsonOut_(payload);
  } catch (err) {
    var errMsg = String(err && err.message ? err.message : err);
    bumpRamStat_('errors_count', 1);
    appendEventLog_('ERROR', 0, RUN_URLFETCH_COUNT, 'doGet:' + action, errMsg);
    return jsonOut_({
      ok: false,
      error: errMsg
    });
  }
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ============================================================================
// ONE-CLICK SETUP & 5-MIN AUTO-SYNC (7m LOOKBACK) + QUOTA LOGGING (v7)
// ============================================================================
function setupAutoSyncTrigger() {
  // Remove ALL old delta sync triggers cleanly (including legacy Trigger B)
  var managed = {
    scheduledDeltaSync: true,
    scheduledDeltaSyncA: true,
    scheduledDeltaSyncB: true,
    installStaggeredTriggerB: true
  };
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (managed[triggers[i].getHandlerFunction()]) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  // Single clean native 5-minute trigger (288 runs/day -> ~10-14 min/24h = ~13% of 90m quota!)
  ScriptApp.newTrigger('scheduledDeltaSyncA')
    .timeBased()
    .everyMinutes(5)
    .create();

  ensureSheets_();
  runScheduledDeltaCore_('setup');
  Logger.log('Single 5-min auto-sync configured (7m lookback): Trigger A active, legacy Trigger B removed.');
}

function installStaggeredTriggerB() {
  // Legacy no-op: clean up if ever invoked
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    var fn = triggers[i].getHandlerFunction();
    if (fn === 'scheduledDeltaSyncB' || fn === 'installStaggeredTriggerB') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
}

function scheduledDeltaSync() {
  runScheduledDeltaCore_('legacy');
}
function scheduledDeltaSyncA() {
  runScheduledDeltaCore_('5m');
}
function scheduledDeltaSyncB() {
  // Self-clean legacy staggered Trigger B so only 1 clean 5-minute trigger remains
  installStaggeredTriggerB();
}

function runScheduledDeltaCore_(slotTag) {
  var tRunStart = Date.now();
  RUN_URLFETCH_COUNT = 0;
  var res = null;
  var runErr = '';
  try {
    res = withSyncLock_(function() {
      // Lightweight once-a-day in-place prune of Andon_Recent (~1-2s, ZERO Jira calls, ZERO 2000-row scan!)
      // Tracked in ScriptProperties (pure string — immune to Google Sheets Date auto-conversion!)
      var todayVn = fmtDateTz_(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
      var props = PropertiesService.getScriptProperties();
      var lastPruneVn = String(props.getProperty('LAST_RECENT_PRUNE_VN') || '');
      if (lastPruneVn !== todayVn) {
        var pr = pruneRecentSheetInPlace_();
        props.setProperty('LAST_RECENT_PRUNE_VN', todayVn);
        appendEventLog_('DAILY_PRUNE', pr.elapsed_sec, 0, 'Recent kept=' + pr.kept + ', removed=' + pr.removed, '');
      }
      // Once-a-day Jira Field Catalog sync (1 tiny GET /rest/api/3/field call)
      var lastCatVn = String(props.getProperty('LAST_FIELD_CATALOG_VN') || '');
      if (lastCatVn !== todayVn) {
        var catRes = syncFieldCatalog_();
        props.setProperty('LAST_FIELD_CATALOG_VN', todayVn);
        appendEventLog_('FIELD_CATALOG', catRes.elapsed_sec, 1, 'Synced ' + catRes.count + ' Jira fields', '');
      }
      // Once-a-day check (final 4 days of month only): if Andon_Issues reaches 4 months, merge oldest 2 into Jira_Archive_YYYY!
      var lastRollVn = String(props.getProperty('LAST_ROLLOVER_CHECK_VN') || '');
      if (lastRollVn !== todayVn) {
        var rollRes = runArchiveRollover_(false);
        props.setProperty('LAST_ROLLOVER_CHECK_VN', todayVn);
        if (rollRes && rollRes.rolled) {
          appendEventLog_('ARCHIVE_ROLLOVER', rollRes.elapsed_sec, 0, rollRes.summary, '');
        }
      }
      // 1x 90-minute safety re-check for unreplied comments moved to No Reply after 20m without a subtask
      var rcRes = processDueNoReplyRechecks_();
      if (rcRes && rcRes.rechecked > 0) {
        appendEventLog_('NO_REPLY_RECHECK_90M', rcRes.elapsed_sec, RUN_URLFETCH_COUNT, 'Rechecked ' + rcRes.rechecked + ' keys: ' + rcRes.keys.join(','), '');
      }
      var deltaRes = syncRecentDelta_(DELTA_LOOKBACK_MIN);

      // Hourly bulk flush of Andon_Recent -> Andon_Issues (avoids touching 7,700-row archive on every 5m tick!)
      var lastFlushMs = parseInt(props.getProperty('LAST_ISSUES_FLUSH_MS') || '0', 10) || 0;
      if ((Date.now() - lastFlushMs) >= 3600000) {
        var flRes = flushRecentToIssuesBulk_();
        props.setProperty('LAST_ISSUES_FLUSH_MS', String(Date.now()));
        if (flRes && flRes.updated > 0) {
          appendEventLog_('HOURLY_FLUSH', flRes.elapsed_sec, 0, 'Flushed ' + flRes.updated + ' recent rows to Andon_Issues', '');
        }
      }
      return deltaRes;
    });
    if (res && res.locked) {
      bumpRamStat_('lock_busy', 1);
      appendEventLog_('LOCK_BUSY', 0, 0, 'trigger:' + slotTag, res.error || 'locked');
    }
  } catch (err) {
    runErr = String(err && err.message ? err.message : err);
    bumpRamStat_('errors_count', 1);
    writeMetaBatch_({ last_error: runErr });
    putLiveMetaRam_({ last_error: runErr });
    appendEventLog_('ERROR', Math.round((Date.now() - tRunStart) / 100) / 10, RUN_URLFETCH_COUNT, 'trigger:' + slotTag, runErr);
  }
  // Record execution duration + flush RAM stats; only log SLOW_TRIGGER > 45s so real ERROR rows aren't crowded out
  var elapsedSec = Math.round(((Date.now() - tRunStart) / 1000 + 0.4) * 10) / 10;
  if (elapsedSec > 45 && !runErr) {
    appendEventLog_('SLOW_TRIGGER', elapsedSec, RUN_URLFETCH_COUNT, 'slot=' + slotTag + ' main=' + ((res && res.fetched_main) || 0) + ' sub=' + ((res && res.fetched_sub) || 0), '');
  }
  recordTriggerQuotaUsage_(
    elapsedSec,
    RUN_URLFETCH_COUNT,
    runErr ? 1 : 0
  );
  RUN_URLFETCH_COUNT = 0;
  return res;
}

function rebuildRecentHotTab() {
  var res = rebuildRecentSheetFromArchive_();
  Logger.log('Rebuilt Andon_Recent hot 3-day tab: ' + JSON.stringify(res));
  return res;
}

function initialBackfillMonth() {
  ensureSheets_();
  var r = resolvePeriodDates_('month', null, null);
  var res = fetchAndMergeRange_(r.start, r.end, false);
  Logger.log('Initial Month Backfill complete: ' + JSON.stringify(res));
  return res;
}

/**
 * One-click v8 migration: expands headers to 56 cols, syncs Andon_Field_Catalog,
 * and force-refreshes the last 4 days (Andon_Recent + matching Andon_Issues rows)
 * with ALL Jira fields + 100% uncapped changelog + worklogs + attachments.
 */
function upgradeAndBackfillRecent() {
  ensureSheets_();
  var cat = syncFieldCatalog_();
  var now = new Date();
  var endVn = fmtDateTz_(now, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  var startVn = fmtDateTz_(new Date(now.getTime() - 3 * 86400000), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  var res = fetchAndMergeRange_(startVn, endVn, true);
  Logger.log('v8 Upgrade & Recent Backfill complete: catalog=' + cat.count + ' fields | ' + JSON.stringify(res));
  return { catalog: cat, sync: res };
}

/**
 * Optional: force-refresh the entire current month with the full 56-column schema.
 */
function backfillFullSchemaMonth() {
  ensureSheets_();
  var cat = syncFieldCatalog_();
  var r = resolvePeriodDates_('month', null, null);
  var res = fetchAndMergeRange_(r.start, r.end, true);
  Logger.log('v8 Full Month Backfill complete: catalog=' + cat.count + ' fields | ' + JSON.stringify(res));
  return { catalog: cat, sync: res };
}

function syncFieldCatalog_() {
  var t0 = Date.now();
  var sh = ensureSheets_().shFieldCatalog;
  var fields = jiraRequest_('get', '/rest/api/3/field', null) || [];
  var nowVn = fmtDateTz_(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm:ss');
  fields.sort(function(a, b) {
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
  var rows = [];
  for (var i = 0; i < fields.length; i++) {
    var fl = fields[i] || {};
    var sc = fl.schema || {};
    rows.push([
      String(fl.id || ''),
      String(fl.name || ''),
      fl.custom ? 'TRUE' : 'FALSE',
      String(sc.type || ''),
      String(sc.items || ''),
      nowVn
    ]);
  }
  sh.clearContents();
  sh.getRange(1, 1, 1, FIELD_CATALOG_HEADERS.length).setValues([FIELD_CATALOG_HEADERS]);
  if (rows.length) {
    sh.getRange(2, 1, rows.length, FIELD_CATALOG_HEADERS.length).setValues(rows);
  }
  return { count: rows.length, elapsed_sec: Math.round((Date.now() - t0) / 100) / 10 };
}

// ============================================================================
// CONFIG & LOCK HELPERS
// ============================================================================
function getConfig_() {
  var props = PropertiesService.getScriptProperties();
  var baseUrl = (props.getProperty('JIRA_BASE_URL') || 'https://kolbiss.jira.com').replace(/\/+$/, '');
  var email = props.getProperty('JIRA_EMAIL') || '';
  var token = props.getProperty('JIRA_API_TOKEN') || '';
  var ssId = props.getProperty('SPREADSHEET_ID') || DEFAULT_SPREADSHEET_ID;
  if (!email || !token) {
    throw new Error('Missing JIRA_EMAIL or JIRA_API_TOKEN in Apps Script -> Project Settings -> Script Properties.');
  }
  return { baseUrl: baseUrl, email: email, token: token, ssId: ssId };
}

function withSyncLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) {
    return { ok: false, locked: true, error: 'Another user is currently syncing. Please wait a few seconds.' };
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// ============================================================================
// GOOGLE SHEET STORAGE LAYER
// ============================================================================
var _EXEC_MAIN_SS = null;

function getSpreadsheet_() {
  if (_EXEC_MAIN_SS) return _EXEC_MAIN_SS;
  var cfg = getConfig_();
  _EXEC_MAIN_SS = SpreadsheetApp.openById(cfg.ssId);
  return _EXEC_MAIN_SS;
}

function ensureSheets_() {
  if (_EXEC_SHEETS_CACHE) return _EXEC_SHEETS_CACHE;
  var ss = getSpreadsheet_();
  var initTab = function(name) {
    var sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      if (sh.getMaxColumns() < ISSUE_HEADERS.length) {
        sh.insertColumnsAfter(sh.getMaxColumns(), ISSUE_HEADERS.length - sh.getMaxColumns());
      }
      sh.getRange(1, 1, 1, ISSUE_HEADERS.length).setValues([ISSUE_HEADERS]);
      sh.setFrozenRows(1);
    } else if (sh.getLastRow() === 0) {
      if (sh.getMaxColumns() < ISSUE_HEADERS.length) {
        sh.insertColumnsAfter(sh.getMaxColumns(), ISSUE_HEADERS.length - sh.getMaxColumns());
      }
      sh.getRange(1, 1, 1, ISSUE_HEADERS.length).setValues([ISSUE_HEADERS]);
      sh.setFrozenRows(1);
    } else if (sh.getLastColumn() < ISSUE_HEADERS.length) {
      // Auto-migrate v1-v7 23-column sheet to v8 56-column full schema cleanly in place!
      if (sh.getMaxColumns() < ISSUE_HEADERS.length) {
        sh.insertColumnsAfter(sh.getMaxColumns(), ISSUE_HEADERS.length - sh.getMaxColumns());
      }
      sh.getRange(1, 1, 1, ISSUE_HEADERS.length).setValues([ISSUE_HEADERS]);
    }
    return sh;
  };
  var shIssues = initTab(SHEET_ISSUES);
  var shRecent = initTab(SHEET_RECENT);
  var shMeta = ss.getSheetByName(SHEET_META);
  if (!shMeta) {
    shMeta = ss.insertSheet(SHEET_META);
    shMeta.appendRow(['key', 'value']);
    shMeta.setFrozenRows(1);
  }
  var shQuota = ss.getSheetByName(SHEET_QUOTA_LOG);
  if (!shQuota) {
    shQuota = ss.insertSheet(SHEET_QUOTA_LOG);
    shQuota.appendRow(QUOTA_LOG_HEADERS);
    shQuota.setFrozenRows(1);
  } else if (shQuota.getLastRow() === 0) {
    shQuota.appendRow(QUOTA_LOG_HEADERS);
    shQuota.setFrozenRows(1);
  } else if (shQuota.getLastColumn() < QUOTA_LOG_HEADERS.length) {
    shQuota.getRange(1, 1, 1, QUOTA_LOG_HEADERS.length).setValues([QUOTA_LOG_HEADERS]);
  }
  var shEvents = ss.getSheetByName(SHEET_EVENT_LOG);
  if (!shEvents) {
    shEvents = ss.insertSheet(SHEET_EVENT_LOG);
    shEvents.appendRow(EVENT_LOG_HEADERS);
    shEvents.setFrozenRows(1);
  } else if (shEvents.getLastRow() === 0) {
    shEvents.appendRow(EVENT_LOG_HEADERS);
    shEvents.setFrozenRows(1);
  }
  var shFieldCatalog = ss.getSheetByName(SHEET_FIELD_CATALOG);
  if (!shFieldCatalog) {
    shFieldCatalog = ss.insertSheet(SHEET_FIELD_CATALOG);
    shFieldCatalog.appendRow(FIELD_CATALOG_HEADERS);
    shFieldCatalog.setFrozenRows(1);
  } else if (shFieldCatalog.getLastRow() === 0) {
    shFieldCatalog.appendRow(FIELD_CATALOG_HEADERS);
    shFieldCatalog.setFrozenRows(1);
  }
  var shNoAction = ss.getSheetByName(SHEET_NO_ACTION);
  if (!shNoAction) {
    shNoAction = ss.insertSheet(SHEET_NO_ACTION);
    shNoAction.appendRow(NO_ACTION_HEADERS);
    shNoAction.setFrozenRows(1);
  } else if (shNoAction.getLastRow() === 0) {
    shNoAction.appendRow(NO_ACTION_HEADERS);
    shNoAction.setFrozenRows(1);
  } else if (shNoAction.getLastColumn() < NO_ACTION_HEADERS.length) {
    shNoAction.getRange(1, 1, 1, NO_ACTION_HEADERS.length).setValues([NO_ACTION_HEADERS]);
  }
  _EXEC_SHEETS_CACHE = {
    shIssues: shIssues,
    shRecent: shRecent,
    shMeta: shMeta,
    shQuota: shQuota,
    shEvents: shEvents,
    shFieldCatalog: shFieldCatalog,
    shNoAction: shNoAction
  };
  return _EXEC_SHEETS_CACHE;
}

function readNoActionMap_() {
  var out = {};
  try {
    var sh = ensureSheets_().shNoAction;
    if (!sh) return out;
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return out;
    var vals = sh.getRange(2, 1, lastRow - 1, NO_ACTION_HEADERS.length).getValues();
    for (var i = 0; i < vals.length; i++) {
      var r = vals[i];
      var oid = String(r[0] || '').trim();
      var state = String(r[5] || '').trim().toLowerCase();
      if (!oid || state !== 'no_action') continue;
      out[oid] = {
        override_id: oid,
        case_id: String(r[1] || '').trim(),
        task_id: String(r[2] || '').trim(),
        subtask_id: String(r[3] || '').trim(),
        metric: String(r[4] || '').trim(),
        action_state: state,
        reason_note: String(r[6] || ''),
        client_tag: String(r[7] || ''),
        case_date_vn: String(r[8] || ''),
        prev_bucket: String(r[9] || ''),
        prev_fmt: String(r[10] || ''),
        snippet: String(r[11] || ''),
        marked_at_utc: String(r[12] || ''),
        marked_at_vn: String(r[13] || '')
      };
    }
  } catch (e) {}
  return out;
}

function handleNoActionUpdate_(params) {
  var metric = String(params.metric || '').trim().toLowerCase();
  var caseId = String(params.case_id || '').trim();
  var op = String(params.op || 'set').trim().toLowerCase(); // 'set' | 'restore' | 'note'
  if (!metric || !caseId) {
    return { ok: false, error: 'Missing metric or case_id' };
  }
  var allowedMetrics = {
    client_reply: true, qs_assessment: true, fixing_speed: true,
    qc2_handover: true, qc2_controller: true,
    quality_deviation: true,
    team_dev: true, qs_dev: true, client_dev: true, dev_labels: true
  };
  if (!allowedMetrics[metric] && !/^[a-z0-9_]{2,40}$/.test(metric)) {
    return { ok: false, error: 'Invalid metric: ' + metric };
  }
  var overrideId = metric + '::' + caseId;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(8000)) {
    return { ok: false, locked: true, error: 'Database is busy — please retry in a moment.' };
  }
  try {
    var sh = ensureSheets_().shNoAction;
    var now = new Date();
    var nowUtc = now.toISOString();
    var nowVn = fmtDateTz_(now, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm:ss');
    var lastRow = sh.getLastRow();
    var foundRowIdx = -1;
    var existing = null;
    if (lastRow >= 2) {
      var rows = sh.getRange(2, 1, lastRow - 1, NO_ACTION_HEADERS.length).getValues();
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i][0] || '').trim() === overrideId) {
          foundRowIdx = i + 2;
          existing = rows[i];
          break;
        }
      }
    }

    var newState = (op === 'restore') ? 'restored' : 'no_action';
    var reasonNote = params.reason !== undefined
      ? String(params.reason || '').trim().slice(0, 300)
      : (existing ? String(existing[6] || '') : '');
    var taskId = String(params.task_id || (existing ? existing[2] : '') || '').trim();
    var subtaskId = String(params.subtask_id || (existing ? existing[3] : '') || '').trim();
    var clientTag = String(params.client_tag || (existing ? existing[7] : '') || '').trim();
    var caseDateVn = String(params.case_date_vn || (existing ? existing[8] : '') || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(caseDateVn)) caseDateVn = "'" + caseDateVn;
    var prevBucket = String(params.prev_bucket || (existing ? existing[9] : '') || '').trim();
    var prevFmt = String(params.prev_fmt || (existing ? existing[10] : '') || '').trim();
    var snippet = String(params.snippet || (existing ? existing[11] : '') || '').replace(/\s+/g, ' ').trim().slice(0, 180);

    var rowArr = [
      overrideId, caseId, taskId, subtaskId, metric,
      newState, reasonNote, clientTag, caseDateVn,
      prevBucket, prevFmt, snippet, nowUtc, nowVn
    ];
    if (foundRowIdx > 0) {
      sh.getRange(foundRowIdx, 1, 1, NO_ACTION_HEADERS.length).setValues([rowArr]);
    } else {
      sh.getRange(sh.getLastRow() + 1, 1, 1, NO_ACTION_HEADERS.length).setValues([rowArr]);
    }

    bumpCacheVersion_();
    appendEventLog_(
      op === 'restore' ? 'NO_ACTION_RESTORE' : 'NO_ACTION_SET',
      0,
      0,
      overrideId + (reasonNote ? (' | ' + reasonNote) : ''),
      ''
    );

    return {
      ok: true,
      override: {
        override_id: overrideId,
        case_id: caseId,
        metric: metric,
        action_state: newState,
        reason_note: reasonNote,
        marked_at_utc: nowUtc,
        marked_at_vn: nowVn
      }
    };
  } finally {
    lock.releaseLock();
  }
}

function bumpRamStatsBatch_(deltas) {
  try {
    var fields = Object.keys(deltas || {});
    if (!fields.length) return;
    var c = CacheService.getScriptCache();
    var keys = fields.map(function(f) { return 'stat_' + f; });
    var vals = c.getAll(keys);
    var nextMap = {};
    for (var i = 0; i < fields.length; i++) {
      var cur = parseInt(vals[keys[i]] || '0', 10) || 0;
      nextMap[keys[i]] = String(cur + (deltas[fields[i]] || 0));
    }
    c.putAll(nextMap, 21600);
  } catch (e) {}
}

function bumpRamStat_(field, delta) {
  var obj = {};
  obj[field] = delta || 1;
  bumpRamStatsBatch_(obj);
}

function drainRamStats_() {
  var fields = ['urlfetch_calls', 'web_hits', 'ram_cache_hits', 'sheet_reads', 'merge_clicks', 'lock_busy', 'errors_count'];
  var out = {};
  try {
    var c = CacheService.getScriptCache();
    var keys = fields.map(function(f) { return 'stat_' + f; });
    var vals = c.getAll(keys);
    var zeroMap = {};
    for (var i = 0; i < fields.length; i++) {
      out[fields[i]] = parseInt(vals[keys[i]] || '0', 10) || 0;
      zeroMap[keys[i]] = '0';
    }
    c.putAll(zeroMap, 21600);
  } catch (e) {
    for (var j = 0; j < fields.length; j++) out[fields[j]] = 0;
  }
  return out;
}

function appendEventLog_(eventType, durSec, urlFetchCnt, details, errStr) {
  try {
    var sh = ensureSheets_().shEvents;
    var nowVn = fmtDateTz_(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm:ss');
    sh.appendRow([nowVn, String(eventType || ''), Number(durSec || 0), Number(urlFetchCnt || 0), String(details || '').slice(0, 300), String(errStr || '').slice(0, 300)]);
    // Keep Andon_Event_Log tidy (cap at latest 400 rows)
    var lr = sh.getLastRow();
    if (lr > 450) {
      sh.deleteRows(2, lr - 401);
    }
  } catch (e) {}
}

function recordTriggerQuotaUsage_(runSec, urlFetchRun, errRun) {
  try {
    var sheets = ensureSheets_();
    var sh = sheets.shQuota;
    var now = new Date();
    var todayVn = fmtDateTz_(now, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
    var nowVn = fmtDateTz_(now, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm:ss');
    var ram = drainRamStats_();
    var lastRow = sh.getLastRow();
    var targetRow = -1;
    var runs = 0, usedSec = 0, maxSec = 0;
    var ufTot = 0, webTot = 0, ramTot = 0, sheetTot = 0, mergeTot = 0, lockTot = 0, errTot = 0;

    if (lastRow >= 2) {
      var vals = sh.getRange(2, 1, lastRow - 1, QUOTA_LOG_HEADERS.length).getValues();
      for (var i = vals.length - 1; i >= 0; i--) {
        var cv = vals[i][0];
        var cellDay = (cv instanceof Date)
          ? fmtDateTz_(cv, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd')
          : String(cv || '').trim().slice(0, 10);
        if (cellDay === todayVn) {
          targetRow = i + 2;
          runs     = Number(vals[i][1]  || 0);
          usedSec  = Number(vals[i][2]  || 0);
          maxSec   = Number(vals[i][6]  || 0);
          ufTot    = Number(vals[i][7]  || 0);
          webTot   = Number(vals[i][8]  || 0);
          ramTot   = Number(vals[i][9]  || 0);
          sheetTot = Number(vals[i][10] || 0);
          mergeTot = Number(vals[i][11] || 0);
          lockTot  = Number(vals[i][12] || 0);
          errTot   = Number(vals[i][13] || 0);
          break;
        }
      }
    }

    runs += 1;
    usedSec = Math.round((usedSec + Number(runSec || 0)) * 10) / 10;
    maxSec  = Math.max(maxSec, Number(runSec || 0));
    ufTot    += Number(urlFetchRun || 0) + ram.urlfetch_calls;
    webTot   += ram.web_hits;
    ramTot   += ram.ram_cache_hits;
    sheetTot += ram.sheet_reads;
    mergeTot += ram.merge_clicks;
    lockTot  += ram.lock_busy;
    errTot   += Number(errRun || 0) + ram.errors_count;

    var usedMin = Math.round((usedSec / 60) * 10) / 10;
    var remMin  = Math.max(0, Math.round(((QUOTA_DAILY_LIMIT_SEC - usedSec) / 60) * 10) / 10);
    var pctUsed = Math.min(100, Math.round((usedSec / QUOTA_DAILY_LIMIT_SEC) * 1000) / 10);

    var rowVals = [
      "'" + todayVn, runs, usedSec, usedMin, remMin, pctUsed,
      maxSec, ufTot, webTot, ramTot, sheetTot, mergeTot, lockTot, errTot, runSec, nowVn
    ];
    if (targetRow > 0) {
      sh.getRange(targetRow, 1, 1, QUOTA_LOG_HEADERS.length).setValues([rowVals]);
    } else {
      sh.appendRow(rowVals);
    }

    var cacheRate = webTot > 0 ? Math.round((ramTot / webTot) * 100) : 100;
    var snapObj = {
      date_vn: todayVn,
      runs_today: runs,
      used_sec: usedSec,
      used_min: usedMin,
      limit_min: Math.round(QUOTA_DAILY_LIMIT_SEC / 60),
      remaining_sec: Math.max(0, Math.round(QUOTA_DAILY_LIMIT_SEC - usedSec)),
      remaining_min: remMin,
      pct_used: pctUsed,
      max_run_sec: maxSec,
      urlfetch_calls: ufTot,
      urlfetch_limit: 20000,
      web_hits: webTot,
      ram_cache_rate: cacheRate,
      merge_clicks: mergeTot,
      lock_busy: lockTot,
      errors_count: errTot,
      last_run_sec: runSec,
      last_run_vn: nowVn,
      schedule_label: 'Every 5m · 7m lookback'
    };
    writeMeta_('quota_snapshot_json', JSON.stringify(snapObj));
    putLiveMetaRam_({ quota: snapObj });
  } catch (e) {
    // Never let quota logging break sync
  }
}

// ============================================================================
// HIGH-CONCURRENCY CHUNKED RAM CACHE (100+ SIMULTANEOUS VIEWERS AT ~0.1s/REQ)
// ============================================================================
function getCacheVersion_() {
  var c = CacheService.getScriptCache();
  var v = c.get('andon_data_ver');
  if (!v) {
    v = String(Date.now());
    c.put('andon_data_ver', v, 21600);
  }
  return v;
}

function bumpCacheVersion_() {
  try {
    CacheService.getScriptCache().put('andon_data_ver', String(Date.now()), 21600);
  } catch (e) {}
}

function putLiveMetaRam_(patch) {
  try {
    var c = CacheService.getScriptCache();
    var cur = safeJson_(c.get('andon_live_meta'), {});
    for (var k in patch) {
      if (Object.prototype.hasOwnProperty.call(patch, k)) cur[k] = patch[k];
    }
    c.put('andon_live_meta', JSON.stringify(cur), 1800);
  } catch (e) {}
}

function cachePutChunkedJson_(baseKey, obj, ttlSec) {
  try {
    var str = JSON.stringify(obj);
    var CHUNK = 85000;
    var c = CacheService.getScriptCache();
    if (str.length <= CHUNK) {
      c.putAll((function() { var o = {}; o[baseKey + '#n'] = '1'; o[baseKey + '#0'] = str; return o; })(), ttlSec);
      return true;
    }
    var n = Math.ceil(str.length / CHUNK);
    if (n > 35) return false; // Guard extreme custom ranges (>2.9 MB)
    var map = {};
    map[baseKey + '#n'] = String(n);
    for (var i = 0; i < n; i++) {
      map[baseKey + '#'+ i] = str.slice(i * CHUNK, (i + 1) * CHUNK);
    }
    c.putAll(map, ttlSec);
    return true;
  } catch (e) {
    return false;
  }
}

function cacheGetChunkedJson_(baseKey) {
  try {
    var c = CacheService.getScriptCache();
    var nStr = c.get(baseKey + '#n');
    if (!nStr) return null;
    var n = parseInt(nStr, 10);
    if (!n || n < 1 || n > 35) return null;
    var keys = [];
    for (var i = 0; i < n; i++) keys.push(baseKey + '#' + i);
    var parts = c.getAll(keys);
    var joined = '';
    for (var j = 0; j < n; j++) {
      var p = parts[keys[j]];
      if (p === undefined || p === null) return null;
      joined += p;
    }
    return JSON.parse(joined);
  } catch (e) {
    return null;
  }
}

function hydrateCachedPayloadTimes_(payload) {
  var now = new Date();
  payload.server_now_utc = now.toISOString();
  payload.oslo_now = fmtDateTz_(now, 'Europe/Oslo', 'yyyy-MM-dd HH:mm:ss');
  payload.vn_now = fmtDateTz_(now, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm:ss');
  try {
    var lm = safeJson_(CacheService.getScriptCache().get('andon_live_meta'), null);
    if (lm) {
      if (lm.last_sync_utc) payload.sync.last_sync_utc = lm.last_sync_utc;
      if (lm.last_sync_status) payload.sync.status = lm.last_sync_status;
      if (lm.quota) payload.quota = lm.quota;
    }
  } catch (e) {}
  var lastDt = parseIsoDate_(payload.sync && payload.sync.last_sync_utc);
  if (payload.sync) {
    payload.sync.sync_age_sec = lastDt ? Math.max(0, Math.floor((now.getTime() - lastDt.getTime()) / 1000)) : null;
  }
  payload.from_ram_cache = true;
  return payload;
}

function getCachedAndonPayload_(mode, startArg, endArg, autoFetch) {
  var period = resolvePeriodDates_(mode, startArg, endArg);
  var ver = getCacheVersion_();
  var suffix = '_' + mode + '_' + period.start + '_' + period.end;
  var cacheKey = 'ap_v19_' + ver + suffix;
  var staleKey = 'ap_v19_stale' + suffix;

  // 1. Fast path: straight from Google RAM in ~0.08s (ZERO Google Sheet reads!)
  var hit = cacheGetChunkedJson_(cacheKey);
  if (hit) {
    return hydrateCachedPayloadTimes_(hit);
  }

  // 2. Thundering-herd protection: if 80-100 viewers miss cache together, ONLY 1 reads the Sheet!
  var lock = LockService.getScriptLock();
  var gotLock = lock.tryLock(8000);
  try {
    if (gotLock) {
      var hit2 = cacheGetChunkedJson_(cacheKey);
      if (hit2) return hydrateCachedPayloadTimes_(hit2);

      var fresh = buildAndonPayload_(mode, startArg, endArg, autoFetch);
      fresh.from_ram_cache = false;
      var todayVn = fmtDateTz_(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
      var ttl = (period.end < todayVn) ? 1800 : (mode === 'daily' ? 360 : 300);
      cachePutChunkedJson_(cacheKey, fresh, ttl);
      cachePutChunkedJson_(staleKey, fresh, 3600);
      return fresh;
    }

    // Lock timed out while another worker is rebuilding -> return stale RAM snapshot if available instead of stampeding Sheet!
    var staleHit = cacheGetChunkedJson_(staleKey);
    if (staleHit) {
      var hydrated = hydrateCachedPayloadTimes_(staleHit);
      hydrated.stale_fallback = true;
      return hydrated;
    }

    var fallbackFresh = buildAndonPayload_(mode, startArg, endArg, autoFetch);
    fallbackFresh.from_ram_cache = false;
    return fallbackFresh;
  } finally {
    if (gotLock) lock.releaseLock();
  }
}

function readTodayQuotaSummary_(meta) {
  var todayVn = fmtDateTz_(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  var snap = safeJson_(meta && meta.quota_snapshot_json, null);
  if (snap && snap.date_vn === todayVn) {
    return snap;
  }
  return {
    date_vn: todayVn,
    runs_today: 0,
    used_sec: 0,
    used_min: 0,
    limit_min: Math.round(QUOTA_DAILY_LIMIT_SEC / 60),
    remaining_sec: QUOTA_DAILY_LIMIT_SEC,
    remaining_min: Math.round(QUOTA_DAILY_LIMIT_SEC / 60),
    pct_used: 0,
    last_run_sec: null,
    last_run_vn: '',
    schedule_label: 'Every 5m · 7m lookback'
  };
}

function readMetaMap_() {
  var sheets = ensureSheets_();
  var sh = sheets.shMeta;
  var lastRow = sh.getLastRow();
  var out = {};
  if (lastRow < 2) return out;
  var vals = sh.getRange(2, 1, lastRow - 1, 2).getValues();
  for (var i = 0; i < vals.length; i++) {
    if (!vals[i][0]) continue;
    var v = vals[i][1];
    out[String(vals[i][0])] = (v instanceof Date)
      ? fmtDateTz_(v, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd')
      : String(v == null ? '' : v);
  }
  return out;
}

function writeMetaBatch_(patchObj) {
  if (!patchObj) return;
  var keysToWrite = Object.keys(patchObj);
  if (!keysToWrite.length) return;
  var sheets = ensureSheets_();
  var sh = sheets.shMeta;
  var lastRow = sh.getLastRow();
  var existingRows = lastRow >= 2 ? sh.getRange(2, 1, lastRow - 1, 2).getValues() : [];
  var rowIdxByKey = {};
  for (var i = 0; i < existingRows.length; i++) {
    var ek = String(existingRows[i][0] || '');
    if (ek) rowIdxByKey[ek] = i;
  }
  var toAppend = [];
  var modified = false;
  for (var j = 0; j < keysToWrite.length; j++) {
    var k = keysToWrite[j];
    var rawStr = String(patchObj[k] == null ? '' : patchObj[k]);
    // Prefix date-like values with apostrophe so Google Sheets NEVER converts them to Date objects
    var safeVal = /^\d{4}-\d{2}-\d{2}$/.test(rawStr) ? ("'" + rawStr) : rawStr;
    if (rowIdxByKey[k] !== undefined) {
      existingRows[rowIdxByKey[k]][1] = safeVal;
      modified = true;
    } else {
      toAppend.push([k, safeVal]);
    }
  }
  if (modified && existingRows.length) {
    sh.getRange(2, 1, existingRows.length, 2).setValues(existingRows);
  }
  if (toAppend.length) {
    sh.getRange(sh.getLastRow() + 1, 1, toAppend.length, 2).setValues(toAppend);
  }
}

function writeMeta_(k, v) {
  var obj = {};
  obj[k] = v;
  writeMetaBatch_(obj);
}

/**
 * Lightweight 2-column fingerprint reader (reads ONLY key + updated_utc — skips megabytes of comments_json!).
 */
function readKeyIndex_(sh) {
  var lastRow = sh.getLastRow();
  var idx = {};
  if (lastRow < 2) return idx;
  var nRows = lastRow - 1;
  var keys = sh.getRange(2, 1, nRows, 1).getValues();
  var ups  = sh.getRange(2, 12, nRows, 1).getValues();
  for (var i = 0; i < nRows; i++) {
    var k = String(keys[i][0] || '').trim();
    if (!k) continue;
    idx[k] = { _rowNum: i + 2, updated_utc: String(ups[i][0] || '') };
  }
  return idx;
}

function sheetCellIso_(val) {
  if (!val && val !== 0) return '';
  if (val instanceof Date) return isNaN(val.getTime()) ? '' : val.toISOString();
  return String(val || '').trim();
}

function readIssuesMapFromSheet_(sh) {
  var lastRow = sh.getLastRow();
  var map = {};
  if (lastRow < 2) return map;
  var readCols = Math.min(ISSUE_HEADERS.length, Math.max(1, sh.getLastColumn()));
  var rows = sh.getRange(2, 1, lastRow - 1, readCols).getValues();
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var key = String(r[0] || '').trim();
    if (!key) continue;
    var cTag = String(r[6] || '').trim();
    var respOp = readCols > 26 ? String(r[26] || '').trim() : '';
    var qcCtrl = readCols > 27 ? String(r[27] || '').trim() : '';
    var cName = readCols > 31 ? String(r[31] || '').trim() : '';
    var compName = readCols > 32 ? String(r[32] || '').trim() : '';
    var tgtTime = readCols > 37 ? sheetCellIso_(r[37]) : '';
    var timeSpent = (readCols > 40 && r[40] !== '' && r[40] !== null) ? Number(r[40]) : null;
    var rejNo = (readCols > 45 && r[45] !== '' && r[45] !== null) ? Number(r[45]) : null;
    var cppStr = readCols > 46 ? String(r[46] || '').trim() : '';
    var oppStr = readCols > 47 ? String(r[47] || '').trim() : '';
    var outPhoto = (readCols > 48 && r[48] !== '' && r[48] !== null) ? Number(r[48]) : null;
    var creditsNum = (readCols > 50 && r[50] !== '' && r[50] !== null) ? Number(r[50]) : null;
    var cppNumFallback = null;
    var basicLegacy = null;
    var hdrLegacy = null;
    var creditLegacy = null;
    if (readCols > 55 && r[55] && (!cTag || !cName || !respOp || !cppStr || !outPhoto || !compName)) {
      var extraF = safeJson_(r[55], null);
      if (extraF) {
        if (!cTag && extraF.customfield_10602) cTag = extractFlatField_(extraF.customfield_10602);
        if (!cName && extraF.customfield_15717) cName = extractFlatField_(extraF.customfield_15717);
        if (!compName && extraF.customfield_15722) compName = extractFlatField_(extraF.customfield_15722);
        if (!compName && extraF.customfield_12000) compName = extractFlatField_(extraF.customfield_12000);
        if (!respOp && extraF.customfield_15302) respOp = String(extraF.customfield_15302 || '').trim();
        if (extraF.customfield_15101 !== undefined && extraF.customfield_15101 !== null && extraF.customfield_15101 !== '') {
          cppNumFallback = Number(extraF.customfield_15101);
        }
        if (!outPhoto && extraF.customfield_15313) outPhoto = Number(extraF.customfield_15313);
        if (extraF.customfield_15310) basicLegacy = Number(extraF.customfield_15310);
        if (extraF.customfield_11501 && !basicLegacy) basicLegacy = Number(extraF.customfield_11501);
        if (extraF.customfield_15311) hdrLegacy = Number(extraF.customfield_15311);
        if (extraF.customfield_15312) creditLegacy = Number(extraF.customfield_15312);
      }
    }
    map[key] = {
      _rowNum: i + 2,
      key: key,
      role: String(r[1] || ''),
      project: String(r[2] || ''),
      issuetype: String(r[3] || ''),
      summary: String(r[4] || ''),
      status: String(r[5] || ''),
      client_tag: cTag,
      assessment_points: String(r[7] || ''),
      labels: String(r[8] || ''),
      assignee: String(r[9] || ''),
      created_utc: sheetCellIso_(r[10]),
      updated_utc: sheetCellIso_(r[11]),
      resolved_utc: sheetCellIso_(r[12]),
      deadline: sheetCellIso_(r[13]),
      local_storage: String(r[14] || ''),
      output_basic: r[15] === '' || r[15] === null ? basicLegacy : Number(r[15]),
      output_hdr: r[16] === '' || r[16] === null ? hdrLegacy : Number(r[16]),
      output_credit: r[17] === '' || r[17] === null ? creditLegacy : Number(r[17]),
      linked_keys_json: String(r[18] || '[]'),
      comments_json: String(r[19] || '[]'),
      history_json: String(r[20] || '[]'),
      description: String(r[21] || ''),
      synced_utc: sheetCellIso_(r[22]),
      responsible_operator: respOp,
      quality_controller: qcCtrl,
      client_name: cName,
      company: compName,
      target_time: tgtTime,
      timespent_sec: isNaN(timeSpent) ? null : timeSpent,
      reject_no: isNaN(rejNo) ? null : rejNo,
      cpp: cppStr,
      cpp_num_fallback: (cppNumFallback !== null && !isNaN(cppNumFallback)) ? cppNumFallback : null,
      opp: oppStr,
      output_photo: (outPhoto !== null && !isNaN(outPhoto)) ? outPhoto : null,
      credits: (creditsNum !== null && !isNaN(creditsNum)) ? creditsNum : null
    };
  }
  return map;
}

function readAllIssuesMap_() {
  return readIssuesMapFromSheet_(ensureSheets_().shIssues);
}

function readRecentIssuesMap_() {
  var sheets = ensureSheets_();
  if (sheets.shRecent.getLastRow() < 2 && sheets.shIssues.getLastRow() >= 2) {
    rebuildRecentSheetFromArchive_();
  }
  return readIssuesMapFromSheet_(sheets.shRecent);
}

function padRowToWidth_(row, width) {
  if (row.length === width) return row;
  if (row.length > width) return row.slice(0, width);
  var out = row.slice();
  while (out.length < width) out.push('');
  return out;
}

function recordToRowVals_(rec) {
  return ISSUE_HEADERS.map(function(h) {
    var val = rec[h];
    if (val === null || val === undefined) return '';
    if (typeof val === 'string') {
      if (val.length > 48000) val = val.slice(0, 48000);
      // Prevent Google Sheets from treating text starting with =/+/-/@ as formulas
      if (val.length > 0 && (val.charAt(0) === '=' || val.charAt(0) === '+')) {
        val = "'" + val;
      }
      return val;
    }
    return val;
  });
}

function upsertToSingleSheet_(sh, records) {
  if (!records || !records.length) return;
  var nCols = ISSUE_HEADERS.length;
  if (sh.getMaxColumns() < nCols) {
    sh.insertColumnsAfter(sh.getMaxColumns(), nCols - sh.getMaxColumns());
  }

  // Fast targeted row updates for small 5-minute delta syncs (<= 15 rows -> avoids reading full sheet)
  if (records.length <= 15) {
    var idx = readKeyIndex_(sh);
    var toAppend = [];
    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      var rowVals = recordToRowVals_(rec);
      if (idx[rec.key] && idx[rec.key]._rowNum > 0) {
        sh.getRange(idx[rec.key]._rowNum, 1, 1, nCols).setValues([rowVals]);
      } else {
        toAppend.push(rowVals);
        idx[rec.key] = { _rowNum: -1 };
      }
    }
    if (toAppend.length) {
      var startRow = sh.getLastRow() + 1;
      sh.getRange(startRow, 1, toAppend.length, nCols).setValues(toAppend);
    }
    return;
  }

  // Bulk in-memory merge for large Fetch & Merge / Backfill batches (10-20x faster than row-by-row!)
  var lastRow = sh.getLastRow();
  var lastCol = Math.max(1, Math.min(sh.getLastColumn(), nCols));
  var matrix = [];
  var rowIdxByKey = {};
  if (lastRow >= 2) {
    var rawRows = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
    for (var r = 0; r < rawRows.length; r++) {
      var padded = padRowToWidth_(rawRows[r], nCols);
      matrix.push(padded);
      var k = String(padded[0] || '').trim();
      if (k) rowIdxByKey[k] = r;
    }
  }
  for (var j = 0; j < records.length; j++) {
    var recB = records[j];
    var rvB = recordToRowVals_(recB);
    if (rowIdxByKey[recB.key] !== undefined) {
      matrix[rowIdxByKey[recB.key]] = rvB;
    } else {
      rowIdxByKey[recB.key] = matrix.length;
      matrix.push(rvB);
    }
  }
  if (matrix.length) {
    sh.getRange(1, 1, 1, nCols).setValues([ISSUE_HEADERS]);
    sh.getRange(2, 1, matrix.length, nCols).setValues(matrix);
  }
}

function upsertIssuesToSheet_(records) {
  if (!records || !records.length) return;
  var sheets = ensureSheets_();
  upsertToSingleSheet_(sheets.shIssues, records);
  var cutoffIso = new Date(Date.now() - RECENT_WINDOW_DAYS * 86400000).toISOString();
  var recentRecs = records.filter(function(r) {
    return !r.updated_utc || r.updated_utc >= cutoffIso;
  });
  if (recentRecs.length) {
    upsertToSingleSheet_(sheets.shRecent, recentRecs);
  }
}

function upsertRecentOnlyToSheet_(records) {
  if (!records || !records.length) return;
  var sheets = ensureSheets_();
  upsertToSingleSheet_(sheets.shRecent, records);
}

function flushRecentToIssuesBulk_() {
  var t0 = Date.now();
  var sheets = ensureSheets_();
  var shR = sheets.shRecent;
  var shI = sheets.shIssues;
  var rLast = shR.getLastRow();
  if (rLast < 2) return { updated: 0, elapsed_sec: 0 };

  var nCols = ISSUE_HEADERS.length;
  var rCols = Math.max(1, Math.min(shR.getLastColumn(), nCols));
  var recentRows = shR.getRange(2, 1, rLast - 1, rCols).getValues();
  var idxI = readKeyIndex_(shI);

  var toSync = [];
  for (var i = 0; i < recentRows.length; i++) {
    var rr = recentRows[i];
    var k = String(rr[0] || '').trim();
    if (!k) continue;
    var upR = String(rr[11] || '');
    if (!idxI[k] || idxI[k].updated_utc !== upR) {
      toSync.push(padRowToWidth_(rr, nCols));
    }
  }
  if (!toSync.length) {
    return { updated: 0, elapsed_sec: Math.round((Date.now() - t0) / 100) / 10 };
  }

  // Bulk in-memory matrix update -> 1 single setValues call on Andon_Issues
  var iLast = shI.getLastRow();
  var iCols = Math.max(1, Math.min(shI.getLastColumn(), nCols));
  var matrix = [];
  var rowMap = {};
  if (iLast >= 2) {
    var rawI = shI.getRange(2, 1, iLast - 1, iCols).getValues();
    for (var j = 0; j < rawI.length; j++) {
      var pad = padRowToWidth_(rawI[j], nCols);
      var ik = String(pad[0] || '').trim();
      if (ik) rowMap[ik] = matrix.length;
      matrix.push(pad);
    }
  }
  for (var m = 0; m < toSync.length; m++) {
    var rk = String(toSync[m][0] || '').trim();
    if (rowMap[rk] !== undefined) matrix[rowMap[rk]] = toSync[m];
    else matrix.push(toSync[m]);
  }
  if (matrix.length) {
    shI.getRange(1, 1, 1, nCols).setValues([ISSUE_HEADERS]);
    shI.getRange(2, 1, matrix.length, nCols).setValues(matrix);
  }
  return { updated: toSync.length, elapsed_sec: Math.round((Date.now() - t0) / 100) / 10 };
}

function pruneRecentSheetInPlace_() {
  var t0 = Date.now();
  var sheets = ensureSheets_();
  var shRecent = sheets.shRecent;
  var lastRow = shRecent.getLastRow();
  if (lastRow < 2) return { kept: 0, removed: 0, elapsed_sec: 0 };
  var nCols = ISSUE_HEADERS.length;
  var readCols = Math.max(1, Math.min(shRecent.getLastColumn(), nCols));
  var cutoffIso = new Date(Date.now() - RECENT_WINDOW_DAYS * 86400000).toISOString();
  var rows = shRecent.getRange(2, 1, lastRow - 1, readCols).getValues();
  var kept = [];
  for (var i = 0; i < rows.length; i++) {
    var up = String(rows[i][11] || '');
    if (up >= cutoffIso) kept.push(padRowToWidth_(rows[i], nCols));
  }
  var removed = rows.length - kept.length;
  if (removed > 0) {
    shRecent.clearContents();
    shRecent.getRange(1, 1, 1, nCols).setValues([ISSUE_HEADERS]);
    if (kept.length) {
      shRecent.getRange(2, 1, kept.length, nCols).setValues(kept);
    }
  }
  var elapsed = Math.round((Date.now() - t0) / 100) / 10;
  return { kept: kept.length, removed: removed, elapsed_sec: elapsed };
}

function rebuildRecentSheetFromArchive_() {
  var sheets = ensureSheets_();
  var shArchive = sheets.shIssues;
  var shRecent = sheets.shRecent;
  var lastRow = shArchive.getLastRow();
  var nCols = ISSUE_HEADERS.length;
  var cutoffIso = new Date(Date.now() - RECENT_WINDOW_DAYS * 86400000).toISOString();

  shRecent.clearContents();
  shRecent.getRange(1, 1, 1, nCols).setValues([ISSUE_HEADERS]);
  if (lastRow < 2) return { kept: 0 };

  var readCols = Math.max(1, Math.min(shArchive.getLastColumn(), nCols));
  var allRows = shArchive.getRange(2, 1, lastRow - 1, readCols).getValues();
  var kept = [];
  for (var i = 0; i < allRows.length; i++) {
    var up = String(allRows[i][11] || '');
    if (up >= cutoffIso) kept.push(padRowToWidth_(allRows[i], nCols));
  }
  if (kept.length) {
    shRecent.getRange(2, 1, kept.length, nCols).setValues(kept);
  }
  return { kept: kept.length, total_archive: allRows.length };
}

// ============================================================================
// DATE & TIMEZONE HELPERS (Vietnam UTC+7 <-> Europe/Oslo CET/CEST)
// ============================================================================
function fmtDateTz_(dt, tz, pattern) {
  if (!dt) return '';
  return Utilities.formatDate(dt, tz, pattern);
}

function parseIsoDate_(isoStr) {
  if (!isoStr) return null;
  if (isoStr instanceof Date) return isNaN(isoStr.getTime()) ? null : isoStr;
  var s = String(isoStr).trim();
  if (!s) return null;
  // Normalize Jira +0100 / +0200 -> +01:00
  s = s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  var dt = new Date(s);
  return isNaN(dt.getTime()) ? null : dt;
}

function fmtDualTimes_(dt) {
  if (!dt) return { utc: '', oslo: '', vn: '' };
  return {
    utc: dt.toISOString(),
    oslo: fmtDateTz_(dt, 'Europe/Oslo', 'yyyy-MM-dd HH:mm:ss'),
    vn: fmtDateTz_(dt, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm:ss')
  };
}

function vnDateRangeToOsloJql_(startVn, endVn) {
  var dtS = new Date(startVn + 'T00:00:00+07:00');
  var dtE = new Date(endVn + 'T23:59:59+07:00');
  dtE = new Date(dtE.getTime() + 60000);
  return {
    startOslo: fmtDateTz_(dtS, 'Europe/Oslo', 'yyyy-MM-dd HH:mm'),
    endOslo: fmtDateTz_(dtE, 'Europe/Oslo', 'yyyy-MM-dd HH:mm')
  };
}

function resolvePeriodDates_(mode, startArg, endArg) {
  var now = new Date();
  var todayVn = fmtDateTz_(now, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  var m = (mode || 'daily').toLowerCase();

  if (m === 'week') {
    var parts = todayVn.split('-');
    var base = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    var dow = (base.getDay() + 6) % 7; // Monday = 0
    var mon = new Date(base.getTime() - dow * 86400000);
    var monStr = Utilities.formatDate(mon, Session.getScriptTimeZone(), 'yyyy-MM-dd');
    var monLbl = Utilities.formatDate(mon, Session.getScriptTimeZone(), 'MMM dd');
    var endLbl = Utilities.formatDate(base, Session.getScriptTimeZone(), 'MMM dd');
    return { start: monStr, end: todayVn, label: 'This Week (' + monLbl + ' – ' + endLbl + ' VN)' };
  }
  if (m === 'month') {
    var p = todayVn.split('-');
    var firstStr = p[0] + '-' + p[1] + '-01';
    var mDate = new Date(Number(p[0]), Number(p[1]) - 1, 1);
    var mLbl = Utilities.formatDate(mDate, Session.getScriptTimeZone(), 'MMMM yyyy');
    return { start: firstStr, end: todayVn, label: 'This Month (' + mLbl + ' VN)' };
  }
  if (m === 'custom' && startArg) {
    var s = String(startArg).slice(0, 10);
    var e = String(endArg || todayVn).slice(0, 10);
    if (e < s) { var tmp = s; s = e; e = tmp; }
    return { start: s, end: e, label: 'Custom (' + s + ' → ' + e + ' VN)' };
  }
  return { start: todayVn, end: todayVn, label: 'Today (' + todayVn + ' VN)' };
}

function fmtDuration_(sec) {
  if (sec === null || sec === undefined || isNaN(sec)) return '—';
  var s = Math.max(0, Math.floor(sec));
  if (s < 60) return s + 's';
  var m = Math.floor(s / 60);
  var r = s % 60;
  if (m < 60) return m + 'm ' + (r < 10 ? '0' : '') + r + 's';
  var h = Math.floor(m / 60);
  var rm = m % 60;
  return h + 'h ' + (rm < 10 ? '0' : '') + rm + 'm';
}

// ============================================================================
// JIRA REST API v3 CLIENT
// ============================================================================
function jiraRequest_(method, path, payload) {
  var cfg = getConfig_();
  var auth = Utilities.base64Encode(cfg.email + ':' + cfg.token);
  var opts = {
    method: method,
    headers: {
      'Authorization': 'Basic ' + auth,
      'Accept': 'application/json',
      'Content-Type': 'application/json'
    },
    muteHttpExceptions: true
  };
  if (payload) opts.payload = JSON.stringify(payload);
  RUN_URLFETCH_COUNT += 1;
  var resp = UrlFetchApp.fetch(cfg.baseUrl + path, opts);
  var code = resp.getResponseCode();
  var text = resp.getContentText();
  if (code >= 400) {
    throw new Error('Jira HTTP ' + code + ': ' + text.slice(0, 260));
  }
  return JSON.parse(text);
}

function jiraSearchJql_(jql, fields, expand, maxTotal) {
  var all = [];
  var token = null;
  var limit = maxTotal || 1500;
  while (all.length < limit) {
    var body = {
      jql: jql,
      fields: fields,
      maxResults: Math.min(100, limit - all.length)
    };
    if (expand) body.expand = expand;
    if (token) body.nextPageToken = token;
    var data = jiraRequest_('post', '/rest/api/3/search/jql', body);
    var issues = data.issues || [];
    for (var i = 0; i < issues.length; i++) all.push(issues[i]);
    token = data.nextPageToken || null;
    if (!token || !issues.length) break;
  }
  return all;
}

function jiraFetchAllChangelog_(issueKey) {
  var all = [];
  var startAt = 0;
  while (startAt < 1000) {
    var data = jiraRequest_('get', '/rest/api/3/issue/' + encodeURIComponent(issueKey) + '/changelog?startAt=' + startAt + '&maxResults=100', null);
    var vals = (data && data.values) ? data.values : [];
    for (var i = 0; i < vals.length; i++) all.push(vals[i]);
    if (!vals.length || data.isLast || all.length >= (data.total || 0)) break;
    startAt += vals.length;
  }
  return all;
}

function jiraFetchAllComments_(issueKey) {
  var all = [];
  var startAt = 0;
  while (startAt < 500) {
    var data = jiraRequest_('get', '/rest/api/3/issue/' + encodeURIComponent(issueKey) + '/comment?startAt=' + startAt + '&maxResults=100', null);
    var vals = (data && data.comments) ? data.comments : [];
    for (var i = 0; i < vals.length; i++) all.push(vals[i]);
    if (!vals.length || all.length >= (data.total || 0)) break;
    startAt += vals.length;
  }
  return all;
}

function jiraFetchAllWorklogs_(issueKey) {
  var all = [];
  var startAt = 0;
  while (startAt < 500) {
    var data = jiraRequest_('get', '/rest/api/3/issue/' + encodeURIComponent(issueKey) + '/worklog?startAt=' + startAt + '&maxResults=100', null);
    var vals = (data && data.worklogs) ? data.worklogs : [];
    for (var i = 0; i < vals.length; i++) all.push(vals[i]);
    if (!vals.length || all.length >= (data.total || 0)) break;
    startAt += vals.length;
  }
  return all;
}

function jiraFetchFullByKeys_(keys) {
  if (!keys || !keys.length) return [];
  // Fetch ALL Jira fields (*all) + full changelog in 1 request per 30 tasks (zero extra API calls!)
  var results = [];
  for (var i = 0; i < keys.length; i += 30) {
    var chunk = keys.slice(i, i + 30);
    var jql = 'key in (' + chunk.map(function(k) { return '"' + k + '"'; }).join(',') + ')';
    var batch = jiraSearchJql_(jql, ['*all'], 'changelog', chunk.length);
    for (var j = 0; j < batch.length; j++) {
      var iss = batch[j];
      // Auto-paginate ONLY on the rare ~1% of mega-issues whose changelog/comments/worklogs exceed 1 page
      if (iss.changelog && iss.changelog.total > (iss.changelog.histories || []).length) {
        try {
          iss.changelog.histories = jiraFetchAllChangelog_(iss.key);
        } catch (e) {}
      }
      var f = iss.fields || {};
      if (f.comment && f.comment.total > (f.comment.comments || []).length) {
        try {
          f.comment.comments = jiraFetchAllComments_(iss.key);
        } catch (e) {}
      }
      if (f.worklog && f.worklog.total > (f.worklog.worklogs || []).length) {
        try {
          f.worklog.worklogs = jiraFetchAllWorklogs_(iss.key);
        } catch (e) {}
      }
      results.push(iss);
    }
  }
  return results;
}

function fetchJiraImagePreview_(attId, issueKey, fileName) {
  var cfg = getConfig_();
  var cache = CacheService.getScriptCache();
  var resolvedId = String(attId || '').replace(/[^\d]/g, '');

  // If older cached row didn't store the attachment id yet, resolve it once by issueKey + fileName (cached 6h)
  if (!resolvedId && issueKey && fileName) {
    var mapKey = 'attmap_' + issueKey;
    var attMap = safeJson_(cache.get(mapKey), null);
    if (!attMap) {
      var iss = jiraRequest_('get', '/rest/api/3/issue/' + encodeURIComponent(issueKey) + '?fields=attachment', null);
      var atts = (iss && iss.fields && iss.fields.attachment) ? iss.fields.attachment : [];
      attMap = {};
      for (var i = 0; i < atts.length; i++) {
        if (atts[i] && atts[i].filename && atts[i].id) {
          attMap[String(atts[i].filename).toLowerCase()] = String(atts[i].id);
        }
      }
      try { cache.put(mapKey, JSON.stringify(attMap), 21600); } catch (e) {}
    }
    resolvedId = attMap[String(fileName).toLowerCase()] || '';
  }

  if (!resolvedId) {
    return { ok: false, error: 'Attachment not found on Jira issue.' };
  }

  var contentUrl = cfg.baseUrl + '/rest/api/3/attachment/content/' + resolvedId;
  var thumbUrl = cfg.baseUrl + '/rest/api/3/attachment/thumbnail/' + resolvedId;
  var imgCacheKey = 'img_prev_' + resolvedId;
  var cachedUri = cache.get(imgCacheKey);
  if (cachedUri) {
    return { ok: true, id: resolvedId, content_url: contentUrl, thumb_url: thumbUrl, data_uri: cachedUri, cached: true };
  }

  // Fetch lightweight Jira thumbnail (no disk/Drive download, RAM-only for instant hover preview)
  var auth = Utilities.base64Encode(cfg.email + ':' + cfg.token);
  var fetchUrl = thumbUrl;
  RUN_URLFETCH_COUNT += 1;
  var resp = UrlFetchApp.fetch(fetchUrl, {
    method: 'get',
    headers: { 'Authorization': 'Basic ' + auth },
    followRedirects: true,
    muteHttpExceptions: true
  });
  if (resp.getResponseCode() >= 400) {
    // Fallback to content URL if Jira has no thumbnail for this image type
    RUN_URLFETCH_COUNT += 1;
    resp = UrlFetchApp.fetch(contentUrl, {
      method: 'get',
      headers: { 'Authorization': 'Basic ' + auth },
      followRedirects: true,
      muteHttpExceptions: true
    });
  }
  if (resp.getResponseCode() >= 400) {
    return { ok: false, id: resolvedId, content_url: contentUrl, error: 'Jira image HTTP ' + resp.getResponseCode() };
  }

  var blob = resp.getBlob();
  var bytes = blob.getBytes();
  var mime = blob.getContentType() || 'image/png';
  // Guard huge raw files (>900KB) so we don't blow JSON payload size
  if (bytes.length > 900000) {
    return { ok: true, id: resolvedId, content_url: contentUrl, thumb_url: thumbUrl, data_uri: null, too_large: true };
  }
  var dataUri = 'data:' + mime + ';base64,' + Utilities.base64Encode(bytes);
  if (dataUri.length < 95000) {
    try { cache.put(imgCacheKey, dataUri, 21600); } catch (e) {}
  }
  return { ok: true, id: resolvedId, content_url: contentUrl, thumb_url: thumbUrl, data_uri: dataUri, cached: false };
}

// ============================================================================
// ADF PARSER (Preserves Bold, Links, Exact Markdown Tables, @Mentions, Image IDs)
// ============================================================================
function parseAdf_(node, attMap) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) {
    return node.map(function(n) { return parseAdf_(n, attMap); }).join('');
  }
  if (typeof node !== 'object') return String(node);
  var t = node.type || '';
  var content = node.content || [];

  if (t === 'text') {
    var txt = node.text || '';
    var marks = node.marks || [];
    var hasLink = null;
    var isStrong = false;
    for (var i = 0; i < marks.length; i++) {
      if (marks[i].type === 'link' && marks[i].attrs && marks[i].attrs.href) {
        hasLink = marks[i].attrs.href;
      } else if (marks[i].type === 'strong') {
        isStrong = true;
      }
    }
    if (hasLink) return '[' + (txt || 'Link') + '](' + hasLink + ')';
    if (isStrong && txt.trim()) return '**' + txt + '**';
    return txt;
  }
  if (t === 'hardBreak') return '\n';
  if (t === 'mention') return (node.attrs && (node.attrs.text || node.attrs.id)) || '@user';
  if (t === 'inlineCard') {
    var u = (node.attrs && node.attrs.url) || '';
    return u ? '[Link](' + u + ')' : '';
  }
  if (t === 'mediaSingle' || t === 'mediaGroup') {
    var mediaNames = [];
    for (var m = 0; m < content.length; m++) {
      var ma = (content[m] && content[m].attrs) || {};
      var fname = ma.alt || ma.id || 'image';
      var aid = (attMap && fname) ? (attMap[String(fname).toLowerCase()] || '') : '';
      mediaNames.push(aid ? (fname + '|' + aid) : fname);
    }
    return '[Attached Image: ' + (mediaNames.join(', ') || 'image') + ']\n';
  }
  if (t === 'table') {
    var rowsMd = [];
    for (var r = 0; r < content.length; r++) {
      var row = content[r];
      if (!row || row.type !== 'tableRow') continue;
      var cells = [];
      var rCont = row.content || [];
      for (var c = 0; c < rCont.length; c++) {
        var cellTxt = parseAdf_(rCont[c].content || [], attMap).trim().replace(/\n+/g, '<br>').replace(/\|/g, '&#124;');
        cells.push(cellTxt);
      }
      rowsMd.push('| ' + cells.join(' | ') + ' |');
      if (r === 0) {
        rowsMd.push('| ' + cells.map(function() { return '---'; }).join(' | ') + ' |');
      }
    }
    return rowsMd.join('\n') + '\n';
  }
  if (t === 'bulletList' || t === 'orderedList') {
    var items = [];
    for (var b = 0; b < content.length; b++) {
      var itTxt = parseAdf_(content[b], attMap).trim();
      if (itTxt) items.push(' • ' + itTxt);
    }
    return items.join('\n') + '\n';
  }
  if (t === 'paragraph' || t === 'heading') {
    return content.map(function(n) { return parseAdf_(n, attMap); }).join('') + '\n';
  }
  if (t === 'blockquote' || t === 'panel') {
    return content.map(function(n) { return parseAdf_(n, attMap); }).join('\n') + '\n';
  }
  return content.map(function(n) { return parseAdf_(n, attMap); }).join('');
}

// ============================================================================
// COMMENT CLASSIFICATION & QS TABLE PARSING (Exact Parity with jira_sync.py)
// ============================================================================
function stripMediaAndLinks_(text) {
  return String(text || '')
    .replace(/\[Attached Image:[^\]]*\]/g, '')
    .replace(/\[[^\]]*\]\([^\)]*\)/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsOperatorName_(text) {
  return !!(text && OPERATOR_NAME_RE.test(text));
}

function isAssessmentTableComment_(body) {
  return !!(body && (body.indexOf('Assessment Steps') >= 0 || body.indexOf('Assessment information') >= 0));
}

function isMultiDeadlineNote_(bodyS) {
  if (!bodyS) return false;
  var s = stripMediaAndLinks_(bodyS);
  var sl = s.toLowerCase();
  if (!/^\s*(?:\d+\s*)?deadlines?\b/.test(sl)) return false;
  // Split/phase deadline booking notes written internally by Inbound Coordinator (CET / Skt / Floor plan / Photo / VS / XO / VR / Draft / Final)
  var hasPhaseOrCet = /\b(?:cet|skt|sketch(?:es)?|floor\s*plan|fp|photo(?:s)?|vs|xo|vr|draft|final|basic|hdr)\b/.test(sl);
  var hasClock = /\b\d{1,2}\s*[:h]\s*\d{2}\b/.test(sl);
  if (!hasPhaseOrCet || !hasClock) return false;
  // Verify no genuine free-form client instructions were appended after the deadline lines
  var rem = sl
    .replace(/\b(?:\d+\s*)?deadlines?\b/g, ' ')
    .replace(/\b(?:cet|skt|sketch(?:es)?|floor\s*plans?|fp|photos?|vs|xo|vr|draft|final|basic|hdr|twilight|day|night|on|at)\b/g, ' ')
    .replace(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/g, ' ')
    .replace(/\b\d{1,2}(?:st|nd|rd|th)?\s*[:h]\s*\d{2}\b/g, ' ')
    .replace(/\b\d{1,2}(?:st|nd|rd|th)?\b/g, ' ')
    .replace(/[\s•\-–—:|,./()]+/g, '');
  return rem.length <= 6;
}

function isRoutineDeliveryNotice_(bodyS) {
  if (!bodyS) return false;
  var bl = String(bodyS || '').toLowerCase();
  var looksDelivery = /\b(?:the\s+sketches?\s+(?:has|have)\s+been\s+finished|your\s+(?:(?:photo|sketch)\s+extra\s+|extra\s+)?order\s+(?:has|have)\s+been\s+(?:finished|completed)|completed\s+product)\b/i.test(bl);
  if (!looksDelivery) return false;
  // Keep replies that contain a fix confirmation, apology, sample, deviation/amendment, or custom explanation as C_CLIENT_ACK
  if (/\b(?:has\s+been\s+fixed|have\s+been\s+fixed|sample|apolog(?:ize|y)|sorry|amendment|deviation|correction|regarding|with\s+our\s+current|we\s+noticed|we\s+were\s+finding|we\s+would\s+like\s+to\s+(?:inform|add)|unable\s+to|could\s+not|impossible|still\s+unsolved|clarify|did\s+not\s+process\s+the\s+duplicate)\b/i.test(bl)) {
    return false;
  }
  var clean = String(bodyS || '')
    .replace(/\[Attached Image:[^\]]*\]/gi, '')
    .replace(/\[([^\]]*)\]\([^\)]*\)/g, '')
    .replace(/https?:\/\/\S+/gi, '');
  var lines = clean.split(/[\r\n]+/);
  var left = [];
  for (var i = 0; i < lines.length; i++) {
    var ln = lines[i].trim();
    if (!ln) continue;
    var ll = ln.toLowerCase();
    if (/^dear\s+(?:sir|madam|client)\b/.test(ll) ||
        /^(?:best|warm|kind)\s+regards\b/.test(ll) ||
        /[-–]\s*on\s+behalf\s+of\s+imagedesk\.?$/.test(ll) ||
        /\bthe\s+sketches?\s+(?:has|have)\s+been\s+finished\b/.test(ll) ||
        /\byour\s+(?:(?:photo|sketch)\s+extra\s+|extra\s+)?order\s+(?:has|have)\s+been\s+(?:finished|completed)\b/.test(ll) ||
        /\bplease\s+click\s+here\s+for\s+(?:the\s+)?completed\s+product\b/.test(ll) ||
        /\bplease\s+click\s+here\s+to\s+access\b/.test(ll) ||
        /\b(?:the\s+)?deadline\s+for\s+(?:the\s+)?photos?\s+will\s+be\b/.test(ll) ||
        /\bklar\s+for\s+overf[øo]ring\b/.test(ll) ||
        /\bthank\s+you\s+for\s+using\s+our\s+service\b/.test(ll) ||
        /\bkindly\s+(?:review|cross-?check)\b/.test(ll) ||
        /\b(?:please\s+let\s+us\s+know|don['’]?t\s+hesitate\s+to\s+contact\s+us|if\s+you\s+(?:have\s+any\s+comments|need\s+(?:any\s+)?further))\b/.test(ll) ||
        /\bwish(?:ing)?\s+you\b.*\b(?:christmas|new\s+year|holiday|wonderful)\b/.test(ll)) {
      continue;
    }
    left.push(ln);
  }
  return left.join('').replace(/[\s.,!?:;\-–—]+/g, '').length < 8;
}

function classifyCommentOrigin_(authorName, body, jsdPublic) {
  var nameL = String(authorName || '').trim().toLowerCase();
  var bodyS = String(body || '').trim();
  var bodyL = bodyS.toLowerCase();
  var plainNoMedia = stripMediaAndLinks_(bodyS);

  if (/sysbot|bot|automation|system/.test(nameL)) {
    return { cat: 'BOT', lbl: 'System Bot' };
  }
  if (nameL.indexOf(' qs') >= 0 || /qs$/.test(nameL) || nameL.indexOf('sqard-') >= 0 ||
      nameL.indexOf('qam -') >= 0 || nameL.indexOf('qam-') >= 0 ||
      nameL.indexOf('tl qs') >= 0 || nameL.indexOf(' atl') >= 0) {
    return { cat: 'QS', lbl: 'QS / TL / QA' };
  }

  var isC = nameL.indexOf('c-') === 0 || nameL.indexOf('c -') === 0 ||
            nameL.indexOf('*co') >= 0 || nameL.indexOf('* co') >= 0;

  var isSubCount =
    /^(?:in\s*\d+|\d+\s*in\b|\d+\s*photos?|\d+\s*files?|\d+\s*examples?)\b/.test(bodyL) ||
    /^\s*\d+\s*in\s*(?:\+\s*\d+\s*examples?)?\s*$/.test(bodyL) ||
    (bodyS.length <= 20 && /^(?:in\s*)?\d+(?:\s*in)?(?:\s*\+\s*\d+.*)?$/.test(bodyL)) ||
    (bodyS.length <= 32 && /^(?:in\s*)?\d+\s*(?:in|ph|sk|hdr|basic|vs|fp|vid|img|pic)s?\b(?:\s*[+,\/]\s*\d+\s*[a-z]+)*\s*$/.test(bodyL)) ||
    /^(?:(?:day|night|evening|morning|interior|exterior)\s*[:\-]?\s*\d+\s*(?:in|out)\b[\s\r\n+,\/•\-]*)+$/i.test(bodyL) ||
    /^\s*\d{1,4}\s*\/\s*\d{1,4}\s*$/.test(bodyL) ||
    bodyL.indexOf('extra order') === 0 ||
    /^folder\s+contains\s*[:\-]?\s*\d+/.test(bodyL) ||
    ((bodyL.match(/:\s*\d+\s*=\s*\d+/g) || []).length >= 2);

  if (isC && isSubCount) {
    return { cat: 'C_SUB_COUNT', lbl: 'C- Sub Count' };
  }
  if (isC && (bodyL.indexOf('leveransemelding') === 0 || bodyL.indexOf('her følger en automatisk melding') === 0)) {
    return { cat: 'C_DELIVERY', lbl: 'C- Delivery Notice' };
  }
  if (isC && isRoutineDeliveryNotice_(bodyS)) {
    return { cat: 'C_DELIVERY', lbl: 'C- Delivery Notice' };
  }

  if (isC && !containsOperatorName_(bodyS)) {
    if (jsdPublic === true) {
      return { cat: 'C_CLIENT_ACK', lbl: 'APC Reply to Client' };
    }
    if (bodyL.indexOf('dear sir') === 0 || bodyL.indexOf('dear client') === 0 ||
        bodyL.indexOf('we have received your comment') >= 0) {
      return { cat: 'C_CLIENT_ACK', lbl: 'APC Reply to Client' };
    }
  }

  if (isC) {
    if (containsOperatorName_(bodyS)) {
      return { cat: 'C_INTERNAL_NOTE', lbl: 'C- Internal Note (Operator Ref)' };
    }
    if (isMultiDeadlineNote_(bodyS)) {
      return { cat: 'C_INTERNAL_NOTE', lbl: 'C- Deadline Split Note' };
    }
    if (/^\s*(?:coo\s*note|note(?:\s+for\s+coo)?)\s*[:\-“"]/.test(bodyL)) {
      return { cat: 'C_INTERNAL_NOTE', lbl: 'C- Coordinator Note' };
    }
    if (/\b(?:same\s*(?:as|with)\s*description)\b/.test(bodyL) || /(?:->|→)\s*no\s*(?:need\s*(?:to\s*)?)?inform\b/.test(bodyL)) {
      return { cat: 'C_INTERNAL_NOTE', lbl: 'C- Internal Note (No Inform)' };
    }
    if (bodyL.indexOf('imagedesk.slack.com') >= 0 && plainNoMedia.length < 40) {
      return { cat: 'C_INTERNAL_NOTE', lbl: 'C- Internal Slack Link' };
    }
    if (/^\s*client\s+confirmed\s+in\s+this\s+task\b/.test(bodyL) && bodyL.indexOf('kolbiss.jira.com/browse/') >= 0) {
      return { cat: 'C_INTERNAL_NOTE', lbl: 'C- Internal Jira Cross-Ref' };
    }
    var internalPats = [
      'no need assessment', 'description is clear', 'deviation type & total',
      'free revision', 'already sent comment', 'already sent to client',
      'clone for phase', 'clone task for phase', '247imagesolution',
      'hl team', '@here', 'distribute output material', 'c: '
    ];
    for (var i = 0; i < internalPats.length; i++) {
      if (bodyL.indexOf(internalPats[i]) >= 0) {
        return { cat: 'C_INTERNAL_NOTE', lbl: 'C- Internal Note' };
      }
    }
    if (/^(?:fix|extra)\s+\d{1,2}[:h]\d{2}/.test(bodyL) && bodyS.length < 80) {
      return { cat: 'C_INTERNAL_NOTE', lbl: 'C- Internal ETA Note' };
    }
    if (bodyL.indexOf('extra:') === 0 || bodyL.indexOf('extra ') === 0) {
      return { cat: 'C_INTERNAL_NOTE', lbl: 'C- Extra Order Note' };
    }
    if (plainNoMedia.length < 3) {
      return { cat: 'C_INTERNAL_NOTE', lbl: 'C- Link / Image Attachment' };
    }
    return { cat: 'CLIENT', lbl: 'Client Instruction (Copied by APC)' };
  }

  if (/ursin production|client|customer/.test(nameL)) {
    return { cat: 'CLIENT', lbl: 'Client Direct Comment' };
  }
  return { cat: 'OPERATOR', lbl: 'Operator / Internal' };
}

function parseStepDurationSec_(raw) {
  if (!raw) return null;
  var s = String(raw).trim().toLowerCase();
  if (!s || s === '-' || s === '—' || s === '0' || s === 'none' || s === 'n/a') return null;
  var re = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes|p|ph|phut|s|sec|secs|second|seconds)\b/gi;
  var m, total = 0, found = false;
  while ((m = re.exec(s)) !== null) {
    found = true;
    var val = parseFloat(m[1]);
    var u = m[2].toLowerCase();
    if (u.indexOf('h') === 0) total += val * 3600;
    else if (u.indexOf('m') === 0 || u.indexOf('p') === 0) total += val * 60;
    else if (u.indexOf('s') === 0) total += val;
  }
  return found ? total : null;
}

function parseQsAssessmentTable_(body) {
  if (!body || (body.indexOf('Assessment Steps') < 0 && body.indexOf('Assessment information') < 0 && body.indexOf('Rejection type') < 0)) {
    return null;
  }
  var lines = String(body).split(/\r?\n/).map(function(l) { return l.trim(); }).filter(function(l) { return l.indexOf('|') === 0; });
  if (lines.length < 3) return null;

  var splitCols = function(ln) {
    return ln.replace(/^\|/, '').replace(/\|$/, '').split('|').map(function(c) { return c.trim(); });
  };
  var headerCols = splitCols(lines[0]).map(function(c) { return c.toLowerCase(); });
  var infoIdx = 1, timeIdx = 2, cooIdx = 3;
  for (var i = 0; i < headerCols.length; i++) {
    if (headerCols[i].indexOf('assessment information') >= 0 || headerCols[i].indexOf('analysis') >= 0) infoIdx = i;
    else if (headerCols[i].indexOf('time-spent') >= 0 || headerCols[i].indexOf('time spent') >= 0) timeIdx = i;
    else if (headerCols[i].indexOf('coo') >= 0 || headerCols[i].indexOf('note') >= 0) cooIdx = i;
  }

  var totalSec = 0, hasTime = false;
  var extracted = {
    rejection_type: '', action: '', quantity_raw: '', quantity_num: null, et: '', labels: '', note_coo: ''
  };

  for (var r = 1; r < lines.length; r++) {
    if (/^\|[\s\-:|]+\|$/.test(lines[r])) continue;
    var cols = splitCols(lines[r]);
    if (cols.length < 2) continue;
    var stepL = cols[0].toLowerCase();
    if (stepL.indexOf('assessment steps') >= 0) continue;

    var infoVal = cols[infoIdx] || '';
    var timeRaw = cols[timeIdx] || '';
    var sec = parseStepDurationSec_(timeRaw);
    if (sec !== null) { hasTime = true; totalSec += sec; }

    if (stepL.indexOf('rejection') >= 0 || stepL.indexOf('deviation') >= 0) {
      extracted.rejection_type = infoVal.replace(/<br\s*\/?>/gi, ' ').trim();
    } else if (stepL.indexOf('action') >= 0 || stepL.indexOf('communication') >= 0) {
      extracted.action = infoVal.replace(/<br\s*\/?>/gi, '\n').trim();
    } else if (stepL.indexOf('quantity') >= 0) {
      extracted.quantity_raw = infoVal.replace(/<br\s*\/?>/gi, ' ').trim();
      var nums = extracted.quantity_raw.match(/\d+(?:\.\d+)?/g);
      if (nums && nums.length) {
        var qs = nums.reduce(function(a, b) { return a + parseFloat(b); }, 0);
        extracted.quantity_num = Math.round(qs) === qs ? Math.round(qs) : Math.round(qs * 100) / 100;
      }
    } else if (stepL.indexOf('estimated') >= 0 || stepL.indexOf('(et)') >= 0) {
      extracted.et = infoVal.replace(/<br\s*\/?>/gi, ' ').trim();
    } else if (stepL.indexOf('label') >= 0) {
      extracted.labels = infoVal.replace(/<br\s*\/?>/gi, ' ').trim();
    }
  }

  return {
    has_time: hasTime,
    total_log_sec: hasTime ? Math.round(totalSec * 10) / 10 : null,
    total_log_fmt: hasTime ? fmtDuration_(totalSec) : '—',
    rejection_type: extracted.rejection_type,
    action: extracted.action,
    quantity_raw: extracted.quantity_raw,
    quantity_num: extracted.quantity_num,
    et: extracted.et,
    labels: extracted.labels
  };
}

function extractPhotoQuantityFromQs_(qsParsed, summary) {
  if (!qsParsed) return null;
  var qRaw = String(qsParsed.quantity_raw || '').trim();
  if (!qRaw) return null;
  if (NON_PHOTO_SERVICE_RE.test(summary || '') || NON_PHOTO_SERVICE_RE.test(qRaw)) return null;
  PHOTO_UNIT_QTY_RE.lastIndex = 0;
  var m, total = 0, found = false;
  while ((m = PHOTO_UNIT_QTY_RE.exec(qRaw)) !== null) {
    found = true;
    total += parseFloat(m[1]);
  }
  if (found && total > 0) {
    return Math.round(total) === total ? Math.round(total) : Math.round(total * 100) / 100;
  }
  if (/^[\s•\-\*]*(?:\d+(?:\.\d+)?)\s*(?:files?|outputs?|pcs?)?[\s\.]*$/i.test(qRaw)) {
    var nm = qRaw.match(/(\d+(?:\.\d+)?)/);
    if (nm) {
      var v = parseFloat(nm[1]);
      if (v > 0) return Math.round(v) === v ? Math.round(v) : Math.round(v * 100) / 100;
    }
  }
  return null;
}

function isClientDescMatch_(clientText, subDesc) {
  if (!clientText || !subDesc) return false;
  var clean = function(s) {
    return stripMediaAndLinks_(s).toLowerCase().replace(/[^a-z0-9æøåäö]+/g, ' ').trim();
  };
  var ct = clean(clientText);
  var sd = clean(subDesc);
  if (ct.length < 15 || sd.length < 15) return false;
  if (sd.indexOf(ct.slice(0, 40)) >= 0) return true;
  var words = ct.split(' ').filter(function(w) { return w.length >= 4; });
  if (words.length < 4) return false;
  var hits = 0;
  for (var i = 0; i < words.length; i++) {
    if (sd.indexOf(words[i]) >= 0) hits++;
  }
  return (hits / words.length) >= 0.65;
}

// ============================================================================
// ISSUE NORMALIZATION + SMART FETCH & MERGE
// ============================================================================
function extractFlatField_(val) {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    return val.map(function(x) { return extractFlatField_(x); }).filter(Boolean).join(', ');
  }
  if (typeof val === 'object') {
    if (val.displayName) return String(val.displayName);
    if (val.value !== undefined && val.value !== null) return String(val.value);
    if (val.name) return String(val.name);
    if (val.key) return String(val.key);
  }
  return '';
}

function numOrBlank_(val) {
  if (val === null || val === undefined || val === '') return '';
  var n = Number(val);
  return isNaN(n) ? '' : n;
}

function simplifyJiraValue_(v, depth) {
  if (v === null || v === undefined || v === '') return null;
  var d = depth || 0;
  if (d > 5) return String(v);
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) {
    if (!v.length) return null;
    var arr = [];
    for (var i = 0; i < v.length; i++) {
      var sv = simplifyJiraValue_(v[i], d + 1);
      if (sv !== null) arr.push(sv);
    }
    return arr.length ? arr : null;
  }
  if (typeof v === 'object') {
    var keys = Object.keys(v);
    if (!keys.length) return null;
    // Skip empty JSM SLA error stubs
    if (v.errorMessage !== undefined && keys.length <= 3) return null;
    // Compact Jira user objects -> displayName
    if (v.displayName && (v.accountId || v.emailAddress || v.self)) return String(v.displayName);
    // Compact Jira option objects -> value
    if (v.value !== undefined && (v.id !== undefined || v.self) && keys.length <= 5) return v.value;
    // Compact Jira named objects -> name
    if (v.name !== undefined && (v.id !== undefined || v.self) && keys.length <= 6 && !v.key) return v.name;
    // Convert any ADF doc custom fields to plain text
    if (v.type === 'doc' && Array.isArray(v.content)) {
      var adfTxt = parseAdf_(v).trim();
      return adfTxt ? adfTxt.slice(0, 2000) : null;
    }
    var out = {};
    var kept = 0;
    for (var k = 0; k < keys.length; k++) {
      var kn = keys[k];
      if (kn === 'self' || kn === 'avatarUrls' || kn === 'iconUrl' || kn === '_links' || kn === 'expand') continue;
      var cv = simplifyJiraValue_(v[kn], d + 1);
      if (cv !== null) {
        out[kn] = cv;
        kept++;
      }
    }
    return kept ? out : null;
  }
  return String(v);
}

var SKIP_IN_ALL_FIELDS_ = {
  comment: true, description: true, attachment: true, worklog: true, issuelinks: true,
  votes: true, watches: true, lastViewed: true, issuerestriction: true,
  aggregateprogress: true, progress: true, workratio: true, statusCategory: true,
  // Already stored in dedicated columns 1-53 (keeps all_fields_json ~50% smaller with zero data loss!)
  project: true, issuetype: true, summary: true, status: true, labels: true, assignee: true,
  created: true, updated: true, resolutiondate: true, priority: true, resolution: true, reporter: true,
  duedate: true, timespent: true, timeoriginalestimate: true, timeestimate: true,
  customfield_10602: true, customfield_14300: true, customfield_10701: true, customfield_11402: true,
  customfield_13400: true, customfield_15652: true, customfield_15653: true, customfield_11502: true,
  customfield_10300: true, customfield_10800: true, customfield_11300: true, customfield_14302: true,
  customfield_14600: true, customfield_14900: true, customfield_15300: true, customfield_15301: true,
  customfield_15400: true, customfield_15663: true, customfield_15664: true, customfield_15667: true,
  customfield_15668: true, customfield_15678: true, customfield_15680: true, customfield_15682: true,
  customfield_15694: true, customfield_15713: true, customfield_15714: true, customfield_15715: true,
  customfield_15716: true, customfield_15717: true, customfield_15721: true, customfield_15722: true
};

function normalizeJiraIssue_(raw, role) {
  var f = raw.fields || {};
  var key = raw.key;

  var clientTag = extractFlatField_(f[FIELD_CLIENT_TAG]) || extractFlatField_(f[FIELD_CLIENT_NAME]) || extractFlatField_(f[FIELD_COMPANY]) || extractFlatField_(f.customfield_12000);
  var assessStr = extractFlatField_(f[FIELD_ASSESSMENT]);

  var linkedKeys = [];
  var links = f.issuelinks || [];
  for (var i = 0; i < links.length; i++) {
    var lk = links[i];
    if (lk.inwardIssue && lk.inwardIssue.key) linkedKeys.push(lk.inwardIssue.key);
    if (lk.outwardIssue && lk.outwardIssue.key) linkedKeys.push(lk.outwardIssue.key);
  }

  var attMap = {};
  var attachmentsOut = [];
  var rawAtts = f.attachment || [];
  for (var ai = 0; ai < rawAtts.length; ai++) {
    var ra = rawAtts[ai];
    if (!ra) continue;
    if (ra.filename && ra.id) {
      attMap[String(ra.filename).toLowerCase()] = String(ra.id);
    }
    var atTime = fmtDualTimes_(parseIsoDate_(ra.created));
    attachmentsOut.push({
      id: String(ra.id || ''),
      file: String(ra.filename || ''),
      mime: String(ra.mimeType || ''),
      size: Number(ra.size || 0),
      author: (ra.author && ra.author.displayName) || '',
      created_vn: atTime.vn
    });
  }

  var rawCmts = (f.comment && f.comment.comments) ? f.comment.comments : [];
  var cmts = [];
  for (var c = 0; c < rawCmts.length; c++) {
    var rc = rawCmts[c];
    var author = (rc.author && rc.author.displayName) || 'Unknown';
    var bodyTxt = parseAdf_(rc.body, attMap).trim();
    if (bodyTxt.length > 5000) bodyTxt = bodyTxt.slice(0, 5000) + '…';
    var jsdPub = (rc.jsdPublic === true || rc.jsdPublic === false) ? rc.jsdPublic : null;
    var cls = classifyCommentOrigin_(author, bodyTxt, jsdPub);
    var tc = fmtDualTimes_(parseIsoDate_(rc.created));
    var tu = fmtDualTimes_(parseIsoDate_(rc.updated || rc.created));
    cmts.push({
      id: String(rc.id || ''),
      author: author,
      category: cls.cat,
      category_label: cls.lbl,
      jsd_public: jsdPub,
      created_utc: tc.utc, created_oslo: tc.oslo, created_vn: tc.vn,
      updated_utc: tu.utc, updated_oslo: tu.oslo, updated_vn: tu.vn,
      body: bodyTxt,
      is_assessment_table: isAssessmentTableComment_(bodyTxt)
    });
  }

  // 100% UNCAPPED chronological changelog history (oldest -> newest, never drops QC2/Closed/timespent!)
  var rawHist = (raw.changelog && raw.changelog.histories) ? raw.changelog.histories : [];
  var hist = [];
  for (var h = 0; h < rawHist.length; h++) {
    var rh = rawHist[h];
    var hAuthor = (rh.author && rh.author.displayName) || 'System';
    var ht = fmtDualTimes_(parseIsoDate_(rh.created));
    var items = rh.items || [];
    for (var hi = 0; hi < items.length; hi++) {
      var it = items[hi];
      hist.push({
        at_utc: ht.utc,
        at_oslo: ht.oslo,
        at_vn: ht.vn,
        author: hAuthor,
        field: String(it.field || ''),
        from: String(it.fromString || ''),
        to: String(it.toString || '')
      });
    }
  }
  hist.sort(function(a, b) {
    return a.at_utc < b.at_utc ? -1 : (a.at_utc > b.at_utc ? 1 : 0);
  });
  var histJson = JSON.stringify(hist);
  if (histJson.length > 47000) {
    // Extreme safety guard (only if an issue ever has >400 history items): keep all critical SOP fields first
    var keyHist = hist.filter(function(x) {
      var fl = x.field.toLowerCase();
      return fl === 'status' || fl === 'assignee' || fl === 'timespent' || fl === 'worklogid' || fl === 'resolution' || fl.indexOf('time') >= 0;
    });
    histJson = JSON.stringify(keyHist);
  }

  // All Jira Worklogs (who logged work, started time in VN/Oslo, seconds, comment)
  var rawWls = (f.worklog && f.worklog.worklogs) ? f.worklog.worklogs : [];
  var worklogsOut = [];
  for (var w = 0; w < rawWls.length; w++) {
    var rw = rawWls[w];
    var wt = fmtDualTimes_(parseIsoDate_(rw.started || rw.created));
    var wCmt = rw.comment ? parseAdf_(rw.comment).trim().slice(0, 500) : '';
    worklogsOut.push({
      id: String(rw.id || ''),
      author: (rw.author && rw.author.displayName) || '',
      started_utc: wt.utc,
      started_oslo: wt.oslo,
      started_vn: wt.vn,
      sec: Number(rw.timeSpentSeconds || 0),
      comment: wCmt
    });
  }

  // Complete catch-all map of EVERY non-empty Jira field (101+ current fields + any future custom fields!)
  var allFieldsClean = {};
  var fKeys = Object.keys(f);
  for (var fk = 0; fk < fKeys.length; fk++) {
    var fid = fKeys[fk];
    if (SKIP_IN_ALL_FIELDS_[fid]) continue;
    var sv = simplifyJiraValue_(f[fid], 0);
    if (sv !== null) {
      allFieldsClean[fid] = sv;
    }
  }

  var createdDt = parseIsoDate_(f.created);
  var updatedDt = parseIsoDate_(f.updated);
  var resolvedDt = parseIsoDate_(f.resolutiondate);

  return {
    // Core 1-23
    key: key,
    role: role,
    project: (f.project && f.project.key) || key.split('-')[0],
    issuetype: (f.issuetype && f.issuetype.name) || '',
    summary: String(f.summary || ''),
    status: (f.status && f.status.name) || '',
    client_tag: clientTag,
    assessment_points: assessStr,
    labels: (f.labels || []).join(', '),
    assignee: (f.assignee && f.assignee.displayName) || '',
    created_utc: createdDt ? createdDt.toISOString() : '',
    updated_utc: updatedDt ? updatedDt.toISOString() : '',
    resolved_utc: resolvedDt ? resolvedDt.toISOString() : '',
    deadline: String(f[FIELD_DEADLINE] || ''),
    local_storage: String(f[FIELD_LOCAL_STORAGE_IN] || f[FIELD_LOCAL_STORAGE] || ''),
    output_basic: numOrBlank_(f[FIELD_OUTPUT_BASIC]),
    output_hdr: numOrBlank_(f[FIELD_OUTPUT_HDR]),
    output_credit: numOrBlank_(f[FIELD_OUTPUT_CREDIT]),
    linked_keys_json: JSON.stringify(linkedKeys),
    comments_json: JSON.stringify(cmts),
    history_json: histJson,
    description: parseAdf_(f.description).trim().slice(0, 20000),
    synced_utc: new Date().toISOString(),
    // Operational SOP columns 24-53
    priority: (f.priority && f.priority.name) || '',
    resolution: (f.resolution && f.resolution.name) || '',
    reporter: (f.reporter && f.reporter.displayName) || '',
    responsible_operator: extractFlatField_(f[FIELD_RESP_OPERATOR]),
    quality_controller: extractFlatField_(f[FIELD_QC]),
    participants: extractFlatField_(f[FIELD_PARTICIPANT]),
    coo_inbound: extractFlatField_(f[FIELD_COO_IN]),
    coo_outbound: extractFlatField_(f[FIELD_COO_OUT]),
    client_name: extractFlatField_(f[FIELD_CLIENT_NAME]),
    company: extractFlatField_(f[FIELD_COMPANY]),
    location: extractFlatField_(f[FIELD_LOCATION]),
    customer_group: extractFlatField_(f[FIELD_CUST_GROUP]) || extractFlatField_(f[FIELD_CUST_GROUP_ALT]),
    services: extractFlatField_(f[FIELD_SERVICES]),
    service_category: extractFlatField_(f[FIELD_SERVICE_CAT]),
    target_time: String(f[FIELD_TARGET_TIME] || ''),
    duedate: String(f.duedate || ''),
    order_created_at: String(f[FIELD_ORDER_CREATED] || ''),
    timespent_sec: numOrBlank_(f.timespent),
    original_est_sec: numOrBlank_(f.timeoriginalestimate),
    remaining_est_sec: numOrBlank_(f.timeestimate),
    ept_min: numOrBlank_(f[FIELD_EPT]),
    delayed_hours: extractFlatField_(f[FIELD_DELAYED_HOURS]),
    reject_no: numOrBlank_(f[FIELD_REJECT_NO]),
    cpp: extractFlatField_(f[FIELD_CPP]),
    opp: extractFlatField_(f[FIELD_OPP]),
    output_photo: numOrBlank_(f[FIELD_OUTPUT_PHOTO]),
    photo_input: numOrBlank_(f[FIELD_PHOTO_INPUT]),
    credits: numOrBlank_(f[FIELD_CREDITS]),
    time_in_status: String(f[FIELD_TIME_IN_STATUS] || ''),
    external_ref_id: String(f[FIELD_EXT_REF_ID] || ''),
    // Complete future-proof raw capture columns 54-56
    worklogs_json: JSON.stringify(worklogsOut),
    attachments_json: JSON.stringify(attachmentsOut),
    all_fields_json: JSON.stringify(allFieldsClean)
  };
}

function fetchAndMergeRange_(startVn, endVn, forceAll) {
  var t0 = Date.now();
  var oslo = vnDateRangeToOsloJql_(startVn, endVn);
  // Fast 2-column fingerprint index (never loads megabytes of comments_json!)
  var existing = readKeyIndex_(ensureSheets_().shIssues);

  var mainJql = 'type = Assignment AND updated >= "' + oslo.startOslo + '" AND updated <= "' + oslo.endOslo + '" ORDER BY updated DESC';
  var subJql = 'project = "IN" AND updated >= "' + oslo.startOslo + '" AND updated <= "' + oslo.endOslo + '" ORDER BY updated DESC';

  // Fingerprint scan (lightweight: key + updated only!)
  var mainScans = jiraSearchJql_(mainJql, ['updated'], null, 1200);
  var subScans = jiraSearchJql_(subJql, ['updated'], null, 1500);

  var needMain = [];
  var skipped = 0;
  for (var i = 0; i < mainScans.length; i++) {
    var ms = mainScans[i];
    var upDt = parseIsoDate_(ms.fields && ms.fields.updated);
    var upIso = upDt ? upDt.toISOString() : '';
    if (!forceAll && existing[ms.key] && existing[ms.key].updated_utc === upIso) {
      skipped++;
    } else {
      needMain.push(ms.key);
    }
  }

  var needSubSet = {};
  for (var j = 0; j < subScans.length; j++) {
    var ss = subScans[j];
    var supDt = parseIsoDate_(ss.fields && ss.fields.updated);
    var supIso = supDt ? supDt.toISOString() : '';
    if (!forceAll && existing[ss.key] && existing[ss.key].updated_utc === supIso) {
      skipped++;
    } else {
      needSubSet[ss.key] = true;
    }
  }

  var fetchedMain = jiraFetchFullByKeys_(needMain);
  var toUpsert = [];
  for (var m = 0; m < fetchedMain.length; m++) {
    var normM = normalizeJiraIssue_(fetchedMain[m], 'MAIN');
    toUpsert.push(normM);
    var lks = JSON.parse(normM.linked_keys_json || '[]');
    for (var l = 0; l < lks.length; l++) {
      if (lks[l].indexOf('IN-') === 0 && !existing[lks[l]]) {
        needSubSet[lks[l]] = true;
      }
    }
  }

  var needSubKeys = Object.keys(needSubSet);
  var fetchedSub = jiraFetchFullByKeys_(needSubKeys);
  for (var s = 0; s < fetchedSub.length; s++) {
    toUpsert.push(normalizeJiraIssue_(fetchedSub[s], 'SUBTASK'));
  }

  upsertIssuesToSheet_(toUpsert);
  recordCoveredRange_(startVn, endVn);

  var elapsed = Math.round((Date.now() - t0) / 100) / 10;
  var msg = 'Fetch & Merge OK: ' + fetchedMain.length + ' main + ' + fetchedSub.length + ' sub updated, ' + skipped + ' unchanged skipped (' + elapsed + 's)';
  var nowIsoM = new Date().toISOString();
  writeMeta_('last_sync_utc', nowIsoM);
  writeMeta_('last_sync_status', msg);
  writeMeta_('last_error', '');
  putLiveMetaRam_({ last_sync_utc: nowIsoM, last_sync_status: msg });
  if (fetchedMain.length > 0 || fetchedSub.length > 0) bumpCacheVersion_();

  return {
    ok: true,
    elapsed_sec: elapsed,
    fetched_main: fetchedMain.length,
    fetched_sub: fetchedSub.length,
    skipped_total: skipped,
    message: msg
  };
}

function syncRecentDelta_(lookbackMin) {
  var t0 = Date.now();
  var mins = lookbackMin || 5;

  // 1. Query Jira FIRST (lightweight key+updated only) — if 0 tasks changed, NEVER touch the 1800-row Sheet!
  var mainJql = 'type = Assignment AND updated >= "-' + mins + 'm" ORDER BY updated DESC';
  var subJql = 'project = "IN" AND updated >= "-' + mins + 'm" ORDER BY updated DESC';

  var mainScans = jiraSearchJql_(mainJql, ['updated'], null, 150);
  var subScans = jiraSearchJql_(subJql, ['updated'], null, 200);

  if (!mainScans.length && !subScans.length) {
    var idleElapsed = Math.round((Date.now() - t0) / 100) / 10;
    var idleMsg = 'Live delta OK (0 changed in ' + idleElapsed + 's)';
    var nowIso0 = new Date().toISOString();
    writeMetaBatch_({ last_sync_utc: nowIso0, last_sync_status: idleMsg, last_error: '' });
    putLiveMetaRam_({ last_sync_utc: nowIso0, last_sync_status: idleMsg });
    return { ok: true, fetched_main: 0, fetched_sub: 0, elapsed_sec: idleElapsed };
  }

  // 2. Check ONLY the tiny 2-column key+updated_utc index in Andon_Recent (3-day hot window!)
  var sheets = ensureSheets_();
  var existing = readKeyIndex_(sheets.shRecent);

  var needMain = [];
  for (var i = 0; i < mainScans.length; i++) {
    var upDt = parseIsoDate_(mainScans[i].fields && mainScans[i].fields.updated);
    var upIso = upDt ? upDt.toISOString() : '';
    if (!existing[mainScans[i].key] || existing[mainScans[i].key].updated_utc !== upIso) {
      needMain.push(mainScans[i].key);
    }
  }
  var needSubSet = {};
  for (var j = 0; j < subScans.length; j++) {
    var supDt = parseIsoDate_(subScans[j].fields && subScans[j].fields.updated);
    var supIso = supDt ? supDt.toISOString() : '';
    if (!existing[subScans[j].key] || existing[subScans[j].key].updated_utc !== supIso) {
      needSubSet[subScans[j].key] = true;
    }
  }

  if (!needMain.length && !Object.keys(needSubSet).length) {
    var skipElapsed = Math.round((Date.now() - t0) / 100) / 10;
    var skipMsg = 'Live delta OK (all up-to-date in ' + skipElapsed + 's)';
    var nowIso1 = new Date().toISOString();
    writeMetaBatch_({ last_sync_utc: nowIso1, last_sync_status: skipMsg, last_error: '' });
    putLiveMetaRam_({ last_sync_utc: nowIso1, last_sync_status: skipMsg });
    return { ok: true, fetched_main: 0, fetched_sub: 0, elapsed_sec: skipElapsed };
  }

  var fetchedMain = jiraFetchFullByKeys_(needMain);
  var toUpsert = [];
  for (var m = 0; m < fetchedMain.length; m++) {
    var normM = normalizeJiraIssue_(fetchedMain[m], 'MAIN');
    toUpsert.push(normM);
    var lks = JSON.parse(normM.linked_keys_json || '[]');
    for (var l = 0; l < lks.length; l++) {
      if (lks[l].indexOf('IN-') === 0 && !existing[lks[l]]) {
        needSubSet[lks[l]] = true;
      }
    }
  }
  var fetchedSub = jiraFetchFullByKeys_(Object.keys(needSubSet));
  for (var s = 0; s < fetchedSub.length; s++) {
    toUpsert.push(normalizeJiraIssue_(fetchedSub[s], 'SUBTASK'));
  }

  // Fast 5-min sync updates ONLY tiny ~900-row Andon_Recent (hourly bulk flush keeps Andon_Issues synced!)
  upsertRecentOnlyToSheet_(toUpsert);
  var elapsed = Math.round((Date.now() - t0) / 100) / 10;
  var msg = 'Live delta OK (' + fetchedMain.length + ' main, ' + fetchedSub.length + ' sub in ' + elapsed + 's)';
  var nowIso2 = new Date().toISOString();
  writeMetaBatch_({ last_sync_utc: nowIso2, last_sync_status: msg, last_error: '' });
  putLiveMetaRam_({ last_sync_utc: nowIso2, last_sync_status: msg });

  // Atomic RAM Cache Pre-Warm: build Daily under newVer BEFORE swapping andon_data_ver (zero cache-miss stampede!)
  if (fetchedMain.length > 0 || fetchedSub.length > 0) {
    try {
      var newVer = String(Date.now());
      var todayP = resolvePeriodDates_('daily', null, null);
      var warmDaily = buildAndonPayload_('daily', null, null, false);
      warmDaily.from_ram_cache = false;
      var suffixD = '_daily_' + todayP.start + '_' + todayP.end;
      cachePutChunkedJson_('ap_v19_' + newVer + suffixD, warmDaily, 360);
      cachePutChunkedJson_('ap_v19_stale' + suffixD, warmDaily, 3600);
      CacheService.getScriptCache().put('andon_data_ver', newVer, 21600);
    } catch (eWarm) {
      bumpCacheVersion_();
    }
  }
  return { ok: true, fetched_main: fetchedMain.length, fetched_sub: fetchedSub.length, elapsed_sec: elapsed };
}

var _EXEC_ARCHIVE_SS_CACHE = {};

function monthsInRange_(startVn, endVn) {
  var sp = String(startVn || '').slice(0, 7).split('-');
  var ep = String(endVn || '').slice(0, 7).split('-');
  if (sp.length < 2 || ep.length < 2) return [];
  var y = Number(sp[0]), m = Number(sp[1]);
  var ey = Number(ep[0]), em = Number(ep[1]);
  var out = [];
  var guard = 0;
  while ((y < ey || (y === ey && m <= em)) && guard < 24) {
    out.push(y + '-' + (m < 10 ? '0' : '') + m);
    m++;
    if (m > 12) { m = 1; y++; }
    guard++;
  }
  return out;
}

function getArchiveSpreadsheetForYear_(yr) {
  var props = PropertiesService.getScriptProperties();
  var extId = props.getProperty('ARCHIVE_' + yr + '_SPREADSHEET_ID')
    || (String(yr) === '2026' ? DEFAULT_ARCHIVE_2026_ID : '')
    || props.getProperty('ARCHIVE_SPREADSHEET_ID')
    || '';
  if (!extId) return null;
  if (_EXEC_ARCHIVE_SS_CACHE[extId] === undefined) {
    try { _EXEC_ARCHIVE_SS_CACHE[extId] = SpreadsheetApp.openById(extId); } catch (e) { _EXEC_ARCHIVE_SS_CACHE[extId] = null; }
  }
  return _EXEC_ARCHIVE_SS_CACHE[extId];
}

function findArchiveSheetForMonth_(yyyyMm) {
  var tabName = 'Issues_' + String(yyyyMm).replace('-', '_');
  var mainSs = getSpreadsheet_();
  var sh = mainSs.getSheetByName(tabName);
  if (sh) return sh;

  var yr = String(yyyyMm).slice(0, 4);
  var extSs = getArchiveSpreadsheetForYear_(yr);
  if (extSs) return extSs.getSheetByName(tabName);
  return null;
}

function isoUtcToVnMonth_(isoStr) {
  var dt = parseIsoDate_(isoStr);
  if (!dt) return '';
  return fmtDateTz_(dt, 'Asia/Ho_Chi_Minh', 'yyyy-MM');
}

function mergeRowsIntoArchiveTab_(archSs, yyyyMm, incomingRows) {
  var tabName = 'Issues_' + String(yyyyMm).replace('-', '_');
  var nCols = ISSUE_HEADERS.length;
  var sh = archSs.getSheetByName(tabName);
  if (!sh) {
    sh = archSs.insertSheet(tabName);
    if (sh.getMaxColumns() < nCols) {
      sh.insertColumnsAfter(sh.getMaxColumns(), nCols - sh.getMaxColumns());
    }
    sh.getRange(1, 1, 1, nCols).setValues([ISSUE_HEADERS]);
    sh.setFrozenRows(1);
  } else {
    if (sh.getMaxColumns() < nCols) {
      sh.insertColumnsAfter(sh.getMaxColumns(), nCols - sh.getMaxColumns());
    }
    if (sh.getLastRow() === 0 || sh.getLastColumn() < nCols) {
      sh.getRange(1, 1, 1, nCols).setValues([ISSUE_HEADERS]);
      sh.setFrozenRows(1);
    }
  }

  // Smart merge by Jira key: keep whichever copy has the newer updated_utc (handles late edits cleanly!)
  var lastRow = sh.getLastRow();
  var matrix = [];
  var idxByKey = {};
  if (lastRow >= 2) {
    var readCols = Math.max(1, Math.min(sh.getLastColumn(), nCols));
    var existing = sh.getRange(2, 1, lastRow - 1, readCols).getValues();
    for (var i = 0; i < existing.length; i++) {
      var padded = padRowToWidth_(existing[i], nCols);
      var ek = String(padded[0] || '').trim();
      if (!ek) continue;
      idxByKey[ek] = matrix.length;
      matrix.push(padded);
    }
  }

  var added = 0, updated = 0, keptExisting = 0;
  for (var j = 0; j < incomingRows.length; j++) {
    var row = padRowToWidth_(incomingRows[j], nCols);
    var k = String(row[0] || '').trim();
    if (!k) continue;
    var incUp = String(row[11] || '');
    if (idxByKey[k] !== undefined) {
      var curRow = matrix[idxByKey[k]];
      var curUp = String(curRow[11] || '');
      if (!curUp || (incUp && incUp >= curUp)) {
        matrix[idxByKey[k]] = row;
        updated++;
      } else {
        keptExisting++;
      }
    } else {
      idxByKey[k] = matrix.length;
      matrix.push(row);
      added++;
    }
  }

  if (matrix.length) {
    sh.getRange(2, 1, matrix.length, nCols).setValues(matrix);
  }
  return { tab: tabName, total: matrix.length, added: added, updated: updated, keptExisting: keptExisting };
}

function queueNoReplyRecheck90m_(issueKey, commentUtcIso) {
  try {
    var tCl = parseIsoDate_(commentUtcIso);
    if (!tCl) return;
    var nowMs = Date.now();
    var ageSec = (nowMs - tCl.getTime()) / 1000;
    if (ageSec < CLIENT_NO_SUBTASK_CUTOFF_SEC || ageSec > 86400) return;
    var props = PropertiesService.getScriptProperties();
    var q = safeJson_(props.getProperty('NO_REPLY_RECHECK_Q'), {});
    var qKey = issueKey + '|' + String(commentUtcIso).slice(0, 19);
    if (q[qKey]) return;
    q[qKey] = {
      key: issueKey,
      comment_ms: tCl.getTime(),
      recheck_at_ms: tCl.getTime() + NO_REPLY_RECHECK_SEC * 1000,
      checked: false
    };
    // Prune entries older than 36h so ScriptProperties stays tiny
    var cutoff = nowMs - 36 * 3600 * 1000;
    var ks = Object.keys(q);
    for (var i = 0; i < ks.length; i++) {
      if ((q[ks[i]].comment_ms || 0) < cutoff) delete q[ks[i]];
    }
    props.setProperty('NO_REPLY_RECHECK_Q', JSON.stringify(q));
  } catch (e) {}
}

function processDueNoReplyRechecks_() {
  var t0 = Date.now();
  try {
    var props = PropertiesService.getScriptProperties();
    var raw = props.getProperty('NO_REPLY_RECHECK_Q');
    if (!raw) return { rechecked: 0, keys: [], elapsed_sec: 0 };
    var q = safeJson_(raw, {});
    var nowMs = Date.now();
    var dueKeysMap = {};
    var changed = false;
    var cutoff = nowMs - 36 * 3600 * 1000;
    var ks = Object.keys(q);
    for (var i = 0; i < ks.length; i++) {
      var item = q[ks[i]];
      if (!item || (item.comment_ms || 0) < cutoff) {
        delete q[ks[i]];
        changed = true;
        continue;
      }
      if (!item.checked && nowMs >= item.recheck_at_ms) {
        dueKeysMap[item.key] = true;
        item.checked = true;
        item.checked_at_ms = nowMs;
        changed = true;
      }
    }
    var dueKeys = Object.keys(dueKeysMap);
    if (!dueKeys.length) {
      if (changed) props.setProperty('NO_REPLY_RECHECK_Q', JSON.stringify(q));
      return { rechecked: 0, keys: [], elapsed_sec: 0 };
    }
    // Force-fetch these exact keys + any newly linked IN-* subtasks 1x after 90m
    var fetchedMain = jiraFetchFullByKeys_(dueKeys);
    var toUpsert = [];
    var needSubSet = {};
    for (var m = 0; m < fetchedMain.length; m++) {
      var normM = normalizeJiraIssue_(fetchedMain[m], 'MAIN');
      toUpsert.push(normM);
      var lks = safeJson_(normM.linked_keys_json, []);
      for (var l = 0; l < lks.length; l++) {
        if (String(lks[l]).indexOf('IN-') === 0) needSubSet[lks[l]] = true;
      }
    }
    var subKeysToFetch = Object.keys(needSubSet);
    if (subKeysToFetch.length) {
      var fetchedSub = jiraFetchFullByKeys_(subKeysToFetch);
      for (var s = 0; s < fetchedSub.length; s++) {
        toUpsert.push(normalizeJiraIssue_(fetchedSub[s], 'SUBTASK'));
      }
    }
    if (toUpsert.length) {
      upsertIssuesToSheet_(toUpsert);
      bumpCacheVersion_();
    }
    props.setProperty('NO_REPLY_RECHECK_Q', JSON.stringify(q));
    return { rechecked: dueKeys.length, keys: dueKeys, elapsed_sec: Math.round((Date.now() - t0) / 100) / 10 };
  } catch (e) {
    return { rechecked: 0, keys: [], elapsed_sec: 0 };
  }
}

function runArchiveRolloverNow() {
  var res = withSyncLock_(function() { return runArchiveRollover_(true); });
  Logger.log('Manual Archive Rollover: ' + JSON.stringify(res));
  return res;
}

/**
 * 2-Month Buffer / 4-Month Automatic Archive Rollover:
 * - Always keeps at least the 2 newest months in live Andon_Issues.
 * - During the final 4 days of a month (or when forceNow=true), if Andon_Issues spans >= 4 distinct months,
 *   merges the oldest months into Issues_YYYY_MM inside Jira_Archive_YYYY (preserving fresher updates by key + updated_utc),
 *   registers them in Andon_Meta, and ONLY after archive writes succeed prunes them from live Andon_Issues.
 */
function runArchiveRollover_(forceNow) {
  var t0 = Date.now();
  var now = new Date();
  var todayVn = fmtDateTz_(now, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  var p = todayVn.split('-');
  var yrNow = Number(p[0]), moNow = Number(p[1]), dayNow = Number(p[2]);
  var daysInMonth = new Date(yrNow, moNow, 0).getDate();

  // Only run during the final 4 days of the month unless manually forced
  if (!forceNow && dayNow < (daysInMonth - 3)) {
    return { rolled: false, reason: 'not_month_end' };
  }

  var sheets = ensureSheets_();
  var shIssues = sheets.shIssues;
  var lastRow = shIssues.getLastRow();
  if (lastRow < 2) return { rolled: false, reason: 'empty' };

  // Fast 2-column scan first (created_utc + updated_utc) to see how many distinct VN months live in Andon_Issues
  var nRows = lastRow - 1;
  var crVals = shIssues.getRange(2, 11, nRows, 1).getValues();
  var upVals = shIssues.getRange(2, 12, nRows, 1).getValues();
  var monthSet = {};
  var rowMonths = [];
  for (var i = 0; i < nRows; i++) {
    var ym = isoUtcToVnMonth_(upVals[i][0]) || isoUtcToVnMonth_(crVals[i][0]) || '';
    rowMonths.push(ym);
    if (ym && /^\d{4}-\d{2}$/.test(ym)) monthSet[ym] = true;
  }

  var sortedMonths = Object.keys(monthSet).sort();
  if (sortedMonths.length < ARCHIVE_TRIGGER_MONTHS) {
    return { rolled: false, reason: 'below_4_months', months: sortedMonths };
  }

  // Keep the 2 newest months in live Andon_Issues; archive all older months (typically oldest 2 months)
  var keepMonths = sortedMonths.slice(sortedMonths.length - ARCHIVE_BUFFER_MONTHS);
  var archiveMonths = sortedMonths.slice(0, sortedMonths.length - ARCHIVE_BUFFER_MONTHS);
  var archiveSet = {};
  for (var am = 0; am < archiveMonths.length; am++) archiveSet[archiveMonths[am]] = true;

  // Read full 56-column rows from Andon_Issues
  var nCols = ISSUE_HEADERS.length;
  var readCols = Math.max(1, Math.min(shIssues.getLastColumn(), nCols));
  var allRows = shIssues.getRange(2, 1, nRows, readCols).getValues();

  var rowsByArchMonth = {};
  var keptRows = [];
  for (var r = 0; r < allRows.length; r++) {
    var rYm = rowMonths[r];
    if (rYm && archiveSet[rYm]) {
      if (!rowsByArchMonth[rYm]) rowsByArchMonth[rYm] = [];
      rowsByArchMonth[rYm].push(allRows[r]);
    } else {
      keptRows.push(padRowToWidth_(allRows[r], nCols));
    }
  }

  // Merge each archived month into its Archive Spreadsheet FIRST (abort pruning if any archive sheet is missing!)
  var results = [];
  var archivedMetaList = [];
  try { archivedMetaList = JSON.parse(readMetaMap_().archived_months || '[]'); } catch (e) {}

  for (var aIdx = 0; aIdx < archiveMonths.length; aIdx++) {
    var mKey = archiveMonths[aIdx];
    var mRows = rowsByArchMonth[mKey] || [];
    if (!mRows.length) continue;
    var archSs = getArchiveSpreadsheetForYear_(mKey.slice(0, 4));
    if (!archSs) {
      throw new Error('Archive spreadsheet not configured for year ' + mKey.slice(0, 4) + ' — rollover aborted safely without deleting any live rows.');
    }
    var mRes = mergeRowsIntoArchiveTab_(archSs, mKey, mRows);
    results.push(mRes);

    // Register month range in Andon_Meta so website reads it from archive with zero Fetch & Merge
    var mp = mKey.split('-');
    var lastDayM = new Date(Number(mp[0]), Number(mp[1]), 0).getDate();
    recordCoveredRange_(mKey + '-01', mKey + '-' + (lastDayM < 10 ? '0' : '') + lastDayM);
    if (archivedMetaList.indexOf(mKey) < 0) archivedMetaList.push(mKey);
  }

  archivedMetaList.sort();
  writeMeta_('archived_months', JSON.stringify(archivedMetaList));

  // All archive merges succeeded -> safely rewrite live Andon_Issues with ONLY the 2 newest buffer months!
  shIssues.clearContents();
  shIssues.getRange(1, 1, 1, nCols).setValues([ISSUE_HEADERS]);
  if (keptRows.length) {
    shIssues.getRange(2, 1, keptRows.length, nCols).setValues(keptRows);
  }
  bumpCacheVersion_();

  var elapsed = Math.round((Date.now() - t0) / 100) / 10;
  var summary = 'Archived [' + archiveMonths.join(',') + '] -> kept [' + keepMonths.join(',') + '] (' + keptRows.length + ' live rows); ' + JSON.stringify(results);
  return { rolled: true, archived_months: archiveMonths, kept_months: keepMonths, kept_rows: keptRows.length, details: results, elapsed_sec: elapsed, summary: summary };
}

function mergeIssueMap_(target, source) {
  var keys = Object.keys(source);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (!target[k] || (source[k].updated_utc && source[k].updated_utc > (target[k].updated_utc || ''))) {
      target[k] = source[k];
    }
  }
}

function readIssuesForRange_(startVn, endVn, mode) {
  // Fast path 1: Daily (or any range strictly inside the last 3 days) -> hot Andon_Recent tab only (~0.4s!)
  var cutoffVn = fmtDateTz_(new Date(Date.now() - 3 * 86400000), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  if (mode === 'daily' || startVn >= cutoffVn) {
    return readRecentIssuesMap_();
  }

  // Smart path 2: Monthly archive routing — opens ONLY the Issues_YYYY_MM tabs overlapping [startVn, endVn]!
  var months = monthsInRange_(startVn, endVn);
  if (!months.length) return readAllIssuesMap_();

  var merged = {};
  var loadedLiveIssues = false;
  for (var i = 0; i < months.length; i++) {
    var archSh = findArchiveSheetForMonth_(months[i]);
    if (archSh) {
      mergeIssueMap_(merged, readIssuesMapFromSheet_(archSh));
    } else if (!loadedLiveIssues) {
      mergeIssueMap_(merged, readAllIssuesMap_());
      // Overlay latest 5-minute updates from Andon_Recent so Week/Month stay 100% live between hourly flushes!
      mergeIssueMap_(merged, readRecentIssuesMap_());
      loadedLiveIssues = true;
    }
  }
  return merged;
}

function recordCoveredRange_(startVn, endVn) {
  var meta = readMetaMap_();
  var list = [];
  try { list = JSON.parse(meta.covered_ranges || '[]'); } catch (e) {}
  var exists = false;
  for (var i = 0; i < list.length; i++) {
    if (list[i][0] === startVn && list[i][1] === endVn) { exists = true; break; }
  }
  if (!exists) list.push([startVn, endVn]);
  if (list.length > 40) list = list.slice(list.length - 40);
  writeMeta_('covered_ranges', JSON.stringify(list));
}

function isRangeCovered_(startVn, endVn) {
  // Recent 4-day window is continuously covered by 5-minute syncRecentDelta_ (never auto-trigger Jira Fetch & Merge!)
  var recentCutoffVn = fmtDateTz_(new Date(Date.now() - 3 * 86400000), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  if (startVn >= recentCutoffVn) return true;

  var meta = readMetaMap_();
  var list = [];
  try { list = JSON.parse(meta.covered_ranges || '[]'); } catch (e) {}

  // Fast exact single-range coverage check
  for (var i = 0; i < list.length; i++) {
    if (list[i][0] <= startVn && list[i][1] >= endVn) return true;
  }

  // Month-by-month coverage check (supports cross-sheet ranges half in Archive + half in live Andon_Issues!)
  var months = monthsInRange_(startVn, endVn);
  if (!months.length) return false;
  var todayVn = fmtDateTz_(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  for (var m = 0; m < months.length; m++) {
    var ym = months[m];
    if (findArchiveSheetForMonth_(ym)) continue;
    var mp = ym.split('-');
    var lastD = new Date(Number(mp[0]), Number(mp[1]), 0).getDate();
    var mStart = (ym + '-01') > startVn ? (ym + '-01') : startVn;
    var mEndFull = ym + '-' + (lastD < 10 ? '0' : '') + lastD;
    var mEnd = mEndFull < endVn ? mEndFull : endVn;
    if (mEnd > recentCutoffVn) mEnd = recentCutoffVn;
    if (mStart > mEnd) continue;
    var coveredM = false;
    for (var j = 0; j < list.length; j++) {
      if (list[j][0] <= mStart && list[j][1] >= mEnd) { coveredM = true; break; }
    }
    if (!coveredM) return false;
  }
  return true;
}

// ============================================================================
// METRICS ENGINE (4 Bounded Buckets + Closed-No-Reply + Photo-Only Fixing)
// ============================================================================

// ============================================================================
// AI56 WORKFLOW SOP & QUALITY DEVIATION EVALUATORS (VN TIME UTC+7)
// ============================================================================
function extractCorePersonName_(nameStr) {
  if (!nameStr) return '';
  var s = String(nameStr).trim();
  if (!s || /^(unassigned|unassigned qc|none|nan|unknown)$/i.test(s)) return '';
  var m = s.match(/([A-Za-zÀ-ỹ\s]+\([A-Za-z0-9_\-\s]+\))/);
  if (m) {
    return m[1].replace(/^[A-Za-z]{1,5}\s*[-–]\s*/, '').trim().toLowerCase();
  }
  var cleaned = s.replace(/^[A-Za-z]{1,5}\s*[-–]\s*/, '').trim();
  cleaned = cleaned.replace(/\s+(?:OS-[A-Za-z0-9]+|QS|SC\/XO|SO-[A-Za-z0-9]+|CO|\*CO|ph:.*)$/i, '').trim();
  cleaned = cleaned.replace(/\s+ph:\d+.*$/i, '').trim();
  return cleaned.toLowerCase();
}

function cleanOperatorShortName_(rawName) {
  if (!rawName) return 'Unknown';
  var s = String(rawName).trim();
  for (var i = 0; i < TEAM_PREFIX_LIST_.length; i++) {
    var p = TEAM_PREFIX_LIST_[i][0];
    if (s.indexOf(p) === 0) { s = s.slice(p.length).trim(); break; }
  }
  s = s.replace(/\s*[\-–]?\s*(JO-[IVX]+|SO-[IVX]+|XO|OJS-[IVX]+|OS-[IVX]+|OP-[IVX]+|OSP-[IVX]+|VO-[IVX]+|STL\s*QS|ATL\s*QS|TL\s*QS|SC\/XO|OP|QS|SC|ph:?\s*[\d\.]+.*)$/ig, '').trim();
  return s || String(rawName).trim();
}

function resolveProductionTeam_(opName, qcName, summaryStr) {
  var opS = String(opName || '').trim();
  var qcS = String(qcName || '').trim();
  var sumS = String(summaryStr || '').trim();
  if (opS.toLowerCase().indexOf('hoang tu') >= 0 || qcS.toLowerCase().indexOf('hoang tu') >= 0) return 'PM';
  if (opS) {
    for (var i = 0; i < TEAM_PREFIX_LIST_.length; i++) {
      if (opS.indexOf(TEAM_PREFIX_LIST_[i][0]) === 0) return TEAM_PREFIX_LIST_[i][1];
    }
    var opLow = opS.toLowerCase();
    if (TEAM_ROSTER_MAP_[opLow]) return TEAM_ROSTER_MAP_[opLow];
    var cleanLow = cleanOperatorShortName_(opS).toLowerCase();
    if (TEAM_ROSTER_MAP_[cleanLow]) return TEAM_ROSTER_MAP_[cleanLow];
    var coreLow = extractCorePersonName_(opS);
    if (coreLow && TEAM_ROSTER_MAP_[coreLow]) return TEAM_ROSTER_MAP_[coreLow];
  }
  if (sumS) {
    for (var j = 0; j < TEAM_PREFIX_LIST_.length; j++) {
      var pref = TEAM_PREFIX_LIST_[j][0];
      if (sumS.indexOf(pref) === 0 || sumS.indexOf(' ' + pref) >= 0) return TEAM_PREFIX_LIST_[j][1];
    }
  }
  return 'Other';
}

function parseCppFloat_(cppRaw, cppNumFallback) {
  if (cppRaw !== undefined && cppRaw !== null && String(cppRaw).trim() !== '') {
    var s = String(cppRaw).trim();
    var m = s.match(/(-?\d+(?:\.\d+)?)/);
    if (m) {
      var f = parseFloat(m[1]);
      if (!isNaN(f)) return f;
    }
  }
  if (cppNumFallback !== undefined && cppNumFallback !== null && !isNaN(cppNumFallback)) {
    return Number(cppNumFallback);
  }
  return null;
}

function sumSubtaskPhotos_(subRec) {
  var outP = (subRec.output_photo !== null && subRec.output_photo !== undefined && !isNaN(subRec.output_photo)) ? Number(subRec.output_photo) : 0;
  if (outP > 0) return outP;
  var b = Number(subRec.output_basic || 0) || 0;
  var h = Number(subRec.output_hdr || 0) || 0;
  var c = Number(subRec.output_credit || 0) || 0;
  var tot = b + h + c;
  return tot > 0 ? tot : 0;
}

function resolveMainClientName_(m) {
  if (!m) return '';
  var cands = [m.client_tag, m.client_name, m.company];
  for (var i = 0; i < cands.length; i++) {
    var v = String(cands[i] || '').trim();
    if (v && !/^(none|nan|other|null|—|-|unassigned client)$/i.test(v)) return v;
  }
  return '';
}

function isMainAssessmentDeviation_(assessStr) {
  var low = String(assessStr || '').toLowerCase();
  if (!low) return false;
  var parts = low.split(',');
  for (var i = 0; i < parts.length; i++) {
    if (parts[i].trim() === 'deviation') return true;
  }
  return low.indexOf('correction a') >= 0 || low.indexOf('yes,deviation') >= 0;
}

function isMainAssessmentBorderline_(assessStr) {
  var low = String(assessStr || '').toLowerCase();
  return low.indexOf('borderline') >= 0 || low.indexOf('correction') >= 0;
}

function pickClientRejectionComments_(mObj) {
  var cmts = (mObj && Array.isArray(mObj.comments)) ? mObj.comments : [];
  var clientCmts = [];
  for (var i = 0; i < cmts.length; i++) {
    var c = cmts[i];
    if (!c) continue;
    var cat = c.category || classifyCommentOrigin_(c.author, c.body || '', c.jsd_public).cat;
    if (cat === 'CLIENT') {
      var body = String(c.body || '').trim();
      if (!body) continue;
      clientCmts.push({
        author: String(c.author || ''),
        created_vn: String(c.created_vn || ''),
        created_oslo: String(c.created_oslo || ''),
        body: body.slice(0, 900)
      });
    }
  }
  if (!clientCmts.length) return { snippet: '', comments: [] };
  var nonQty = clientCmts.filter(function(x) {
    return !/^\s*(?:\d+\s*(?:basic|hdr|credit|credits|photo|photos|img|images|pic|pics|dusk|fp)\b[\s\n,]*)+$/i.test(x.body);
  });
  var pool = nonQty.length ? nonQty : clientCmts;
  var best = pool[pool.length - 1];
  var snip = best.body.replace(/\s+/g, ' ').trim().slice(0, 260);
  var outList = pool.slice(-4);
  return { snippet: snip, comments: outList };
}

function fmtSignedLead_(gapSec) {
  if (gapSec === null || gapSec === undefined || isNaN(gapSec)) return '—';
  if (gapSec >= 0) return fmtDuration_(gapSec) + ' before DL';
  return 'Late ' + fmtDuration_(Math.abs(gapSec));
}

function analyzeSubtaskForAi56_(sObj, refNow) {
  var refMs = refNow.getTime();
  var hist = sObj.history || [];
  var dlDt = parseIsoDate_(sObj.deadline) || parseIsoDate_(sObj.target_time);
  var crDt = parseIsoDate_(sObj.created_utc);
  var resDt = parseIsoDate_(sObj.resolved_utc);
  var crVn = crDt ? fmtDualTimes_(crDt).vn : '';
  var dlVn = dlDt ? fmtDualTimes_(dlDt).vn : '';
  var resVn = resDt ? fmtDualTimes_(resDt).vn : '';

  var opRaw = String(sObj.responsible_operator || '').trim();
  var qcConfirmedRaw = String(sObj.quality_controller || '').trim();
  var qcRaw = qcConfirmedRaw;
  var curAssigneeRaw = String(sObj.assignee || '').trim();
  var team = resolveProductionTeam_(opRaw, qcRaw || curAssigneeRaw, sObj.summary || '');
  var photosTot = sumSubtaskPhotos_(sObj);
  var cppVal = parseCppFloat_(sObj.cpp, sObj.cpp_num_fallback);
  var isCppDev = (cppVal !== null && cppVal < 0);

  var statusEvs = [];
  var prioEvs = [];
  for (var hi = 0; hi < hist.length; hi++) {
    var ev = hist[hi];
    var fLow = String(ev.field || '').toLowerCase();
    var eDt = parseIsoDate_(ev.at_utc);
    if (!eDt) continue;
    if (fLow === 'status') {
      statusEvs.push({ dt: eDt, ms: eDt.getTime(), vn: ev.at_vn || fmtDualTimes_(eDt).vn, author: String(ev.author || ''), from: String(ev.from || ''), to: String(ev.to || '') });
    } else if (fLow === 'priority') {
      prioEvs.push({ dt: eDt, ms: eDt.getTime(), vn: ev.at_vn || fmtDualTimes_(eDt).vn, author: String(ev.author || ''), from: String(ev.from || ''), to: String(ev.to || '') });
    }
  }

  var firstQc2Dt = null;
  var firstQc2Vn = '';
  var lastQc2Dt = null;
  var lastQc2Vn = '';
  var currQc2Start = null;
  var currQc2Vn = '';
  var qc2Rounds = [];
  var totalQc2Sec = 0;
  var totalActiveQcSec = 0;
  var totalQueueWaitSec = 0;
  var maxRoundSec = 0;
  var rejCount = 0;
  var botRe = /(Jira Misc Workflow|Automation for Jira|mr Sysbot)/i;

  for (var si = 0; si < statusEvs.length; si++) {
    var sev = statusEvs[si];
    if (sev.to === 'Quality Control 2') {
      if (!firstQc2Dt) { firstQc2Dt = sev.dt; firstQc2Vn = sev.vn; }
      lastQc2Dt = sev.dt; lastQc2Vn = sev.vn;
      currQc2Start = sev;
      currQc2Vn = sev.vn;
    } else if (sev.from === 'Quality Control 2' && currQc2Start) {
      var dur = Math.max(0, (sev.ms - currQc2Start.ms) / 1000);
      var isRej = /^(Rejected|In Progress|Correction|Amendment|Pending Action|Pending Scheduling|Scheduled for Production)$/i.test(sev.to);
      if (isRej) rejCount++;

      var qcStartMs = null;
      var qcStartAuth = '';
      for (var pi = 0; pi < prioEvs.length; pi++) {
        var pev = prioEvs[pi];
        if (pev.ms >= currQc2Start.ms && pev.ms <= sev.ms) {
          if (pev.from.toLowerCase() === 'blocker' && pev.to.toLowerCase() !== 'blocker') {
            qcStartMs = pev.ms; qcStartAuth = pev.author; break;
          } else if (pev.to.toLowerCase() !== 'blocker' && qcStartMs === null) {
            qcStartMs = pev.ms; qcStartAuth = pev.author;
          }
        }
      }
      var qWait = qcStartMs !== null ? Math.max(0, (qcStartMs - currQc2Start.ms) / 1000) : dur;
      var aQc = qcStartMs !== null ? Math.max(0, (sev.ms - qcStartMs) / 1000) : 0;
      var insp = qcStartAuth || sev.author;
      if (!qcRaw && insp && !botRe.test(insp)) qcRaw = insp;

      totalQc2Sec += dur;
      totalActiveQcSec += aQc;
      totalQueueWaitSec += qWait;
      if (dur > maxRoundSec) maxRoundSec = dur;
      qc2Rounds.push({
        n: qc2Rounds.length + 1,
        start_vn: currQc2Vn,
        end_vn: sev.vn,
        dur_sec: Math.round(dur),
        active_sec: Math.round(aQc),
        wait_sec: Math.round(qWait),
        to: sev.to,
        rejected: isRej,
        inspector: insp
      });
      currQc2Start = null;
    }
  }

  var curStatus = String(sObj.status || '');
  var isInQc2Now = (curStatus === 'Quality Control 2');
  var liveQc2Sec = 0;
  var liveActiveQcSec = 0;
  var liveQueueWaitSec = 0;
  if (isInQc2Now && currQc2Start) {
    lastQc2Dt = currQc2Start.dt;
    lastQc2Vn = currQc2Vn;
    liveQc2Sec = Math.max(0, (refMs - currQc2Start.ms) / 1000);
    var liveStartMs = null;
    for (var pi2 = 0; pi2 < prioEvs.length; pi2++) {
      var pev2 = prioEvs[pi2];
      if (pev2.ms >= currQc2Start.ms && pev2.to.toLowerCase() !== 'blocker') {
        liveStartMs = pev2.ms;
        if (!qcRaw && pev2.author && !botRe.test(pev2.author)) qcRaw = pev2.author;
        break;
      }
    }
    if (liveStartMs !== null) {
      liveQueueWaitSec = Math.max(0, (liveStartMs - currQc2Start.ms) / 1000);
      liveActiveQcSec = Math.max(0, (refMs - liveStartMs) / 1000);
    } else {
      liveQueueWaitSec = liveQc2Sec;
    }
  }

  // Temporary Quality Controller: if subtask isn't closed yet and Quality Controller field is blank, use current Jira Assignee
  var qcIsTemp = false;
  var isClosedSubNow = /^(Closed|Done|Resolved|Cancelled)$/i.test(curStatus);
  if (!qcRaw && !isClosedSubNow && curAssigneeRaw && !botRe.test(curAssigneeRaw) &&
      (isInQc2Now || qc2Rounds.length > 0) &&
      (curAssigneeRaw !== opRaw || /\b(?:QS|OJS|QC)\b/i.test(curAssigneeRaw))) {
    qcRaw = curAssigneeRaw;
    qcIsTemp = true;
  }

  var effQc2Sec = Math.max(maxRoundSec, totalQc2Sec, liveQc2Sec);
  var effActiveSec = totalActiveQcSec + liveActiveQcSec;
  var effWaitSec = totalQueueWaitSec + liveQueueWaitSec;
  var secPerPhoto = (photosTot > 0 && effActiveSec > 0) ? (Math.round((effActiveSec / photosTot) * 10) / 10) : (photosTot > 0 && qc2Rounds.length > 0 && effActiveSec === 0 ? 0 : null);
  var isSkipped12s = (photosTot > 0 && qc2Rounds.length > 0 && secPerPhoto !== null && secPerPhoto < QC_SKIPPED_SEC_PER_PHOTO);
  var dlGapSec = (dlDt && firstQc2Dt) ? ((dlDt.getTime() - firstQc2Dt.getTime()) / 1000) : null;
  var dlRemSec = (!firstQc2Dt && dlDt && !/^(Closed|Done|Resolved|Cancelled)$/i.test(curStatus)) ? ((dlDt.getTime() - refMs) / 1000) : null;
  var rejectTotal = Math.max(rejCount, Number(sObj.reject_no || 0) || 0);

  return {
    dlDt: dlDt, dlVn: dlVn, crDt: crDt, crVn: crVn, resVn: resVn,
    opRaw: opRaw, opClean: opRaw ? cleanOperatorShortName_(opRaw) : 'Unassigned',
    qcConfirmedRaw: qcConfirmedRaw,
    qcRaw: qcRaw, qcClean: qcRaw ? cleanOperatorShortName_(qcRaw) : 'Unassigned', qcIsTemp: qcIsTemp,
    team: team, photosTot: photosTot, cppVal: cppVal, isCppDev: isCppDev,
    firstQc2Dt: firstQc2Dt, firstQc2Vn: firstQc2Vn,
    lastQc2Dt: lastQc2Dt, lastQc2Vn: lastQc2Vn,
    isInQc2Now: isInQc2Now,
    liveQc2StartUtc: (isInQc2Now && currQc2Start) ? currQc2Start.dt.toISOString() : '',
    effQc2Sec: Math.round(effQc2Sec * 10) / 10,
    effActiveSec: Math.round(effActiveSec * 10) / 10,
    effWaitSec: Math.round(effWaitSec * 10) / 10,
    secPerPhoto: secPerPhoto,
    isSkipped12s: isSkipped12s,
    dlGapSec: dlGapSec !== null ? Math.round(dlGapSec * 10) / 10 : null,
    dlRemSec: dlRemSec !== null ? Math.round(dlRemSec * 10) / 10 : null,
    dlUtc: dlDt ? dlDt.toISOString() : '',
    rejectTotal: rejectTotal,
    qc2Rounds: qc2Rounds
  };
}

function devRateToHealth_(devPct) {
  if (devPct <= DEV_TARGET_PCT) {
    return Math.round(90 + (1 - devPct / Math.max(0.01, DEV_TARGET_PCT)) * 10);
  }
  if (devPct <= DEV_WARN_MAX_PCT) {
    var r = (devPct - DEV_TARGET_PCT) / (DEV_WARN_MAX_PCT - DEV_TARGET_PCT);
    return Math.round(89 - r * 9);
  }
  var s = Math.min(1, (devPct - DEV_WARN_MAX_PCT) / 5.0);
  return Math.round(75 - s * 55);
}

function devRateLight_(devPct) {
  return devPct <= DEV_TARGET_PCT ? 'green' : (devPct <= DEV_WARN_MAX_PCT ? 'amber' : 'red');
}

function buildAndonPayload_(mode, startArg, endArg, autoFetch) {
  var cfg = getConfig_();
  var period = resolvePeriodDates_(mode, startArg, endArg);
  if (autoFetch && !isRangeCovered_(period.start, period.end)) {
    withSyncLock_(function() {
      fetchAndMergeRange_(period.start, period.end, false);
    });
  }

  // Monthly archive router: Daily -> Andon_Recent; Archived months -> Issues_YYYY_MM; Current -> Andon_Issues
  var allMap = readIssuesForRange_(period.start, period.end, mode);
  var noActionMap = readNoActionMap_();
  var mainRows = [];
  var subMap = {};
  var keys = Object.keys(allMap);
  for (var k = 0; k < keys.length; k++) {
    var rec = allMap[keys[k]];
    rec.comments = safeJson_(rec.comments_json, []);
    rec.history = safeJson_(rec.history_json, []);
    rec.linked_keys = safeJson_(rec.linked_keys_json, []);
    if (rec.role === 'MAIN') mainRows.push(rec);
    else subMap[rec.key] = rec;
  }

  var refNow = new Date();
  var cases = [];
  var fixingRecords = [];
  var seenSubsForFix = {};

  for (var mi = 0; mi < mainRows.length; mi++) {
    var m = mainRows[mi];
    var mComments = m.comments;
    // Dynamic re-classification so rule updates apply immediately to cached rows
    for (var ci = 0; ci < mComments.length; ci++) {
      var rCls = classifyCommentOrigin_(mComments[ci].author, mComments[ci].body, mComments[ci].jsd_public);
      mComments[ci].category = rCls.cat;
      mComments[ci].category_label = rCls.lbl;
    }

    var subKeys = m.linked_keys.filter(function(lk) { return lk.indexOf('IN-') === 0 && subMap[lk]; });
    var n = mComments.length;
    var i = 0;
    var threadIdx = 0;

    while (i < n) {
      var c = mComments[i];
      if (c.category !== 'CLIENT') { i++; continue; }
      var bodyS = String(c.body || '').trim();
      if (!bodyS) { i++; continue; }

      threadIdx++;
      var clientCmts = [c];
      var replyCmt = null;
      var mainQsCmts = [];
      var j = i + 1;
      var isSendApproval = bodyS.toLowerCase().indexOf('send to client') >= 0;

      while (j < n) {
        var nxt = mComments[j];
        var nc = nxt.category;
        var nb = String(nxt.body || '').toLowerCase();
        if (nc === 'CLIENT') {
          if (replyCmt !== null || mainQsCmts.length) break;
          if (String(nxt.body || '').trim()) clientCmts.push(nxt);
        } else if (nc === 'C_CLIENT_ACK') {
          if (replyCmt === null) replyCmt = nxt;
        } else if (nc === 'C_DELIVERY' && isSendApproval) {
          if (replyCmt === null) replyCmt = nxt;
        } else if (nc === 'QS' || (nc === 'OPERATOR' && /assessment steps|deviation|borderline|label:|et:/.test(nb))) {
          mainQsCmts.push(nxt);
        }
        j++;
      }

      // Skip short client green-light confirmations ("ok, please process", "Sounds good. Please proceed.")
      var hasPriorAck = false;
      for (var p = 0; p < i; p++) {
        if (mComments[p].category === 'C_CLIENT_ACK') { hasPriorAck = true; break; }
      }
      var plainCl = stripMediaAndLinks_(bodyS).toLowerCase();
      var isProceedConfirm =
        replyCmt === null && hasPriorAck && plainCl.length <= 65 &&
        /^(?:(?:ok(?:ay)?|sounds?\s+good|looks?\s+good|great|perfect|yes|sure|fine|thanks?|thank\s+you)[\s,!.]+)*(?:please\s+)?(?:proceed|process|go\s+ahead|continue|do\s+it|confirmed?)(?:[\s,!.]*(?:thanks?|thank\s+you))?[\s,!.]*$/.test(plainCl);
      if (isProceedConfirm) {
        i = Math.max(i + 1, j);
        continue;
      }

      var firstCl = clientCmts[0];
      var clDateVn = String(firstCl.created_vn || '').slice(0, 10);
      if (!(period.start <= clDateVn && clDateVn <= period.end)) {
        i = Math.max(i + 1, j);
        continue;
      }

      var tClient = parseIsoDate_(firstCl.created_utc);
      var tReply = replyCmt ? parseIsoDate_(replyCmt.created_utc) : null;

      // Match linked subtask
      var clientTexts = clientCmts.map(function(x) { return x.body || ''; }).filter(function(b) { return b && b.trim().indexOf('[Attached Image:') !== 0; });
      var matchedSub = null;
      var matchedByDesc = false;
      for (var sIdx = 0; sIdx < subKeys.length; sIdx++) {
        var sObj = subMap[subKeys[sIdx]];
        for (var ctI = 0; ctI < clientTexts.length; ctI++) {
          if (isClientDescMatch_(clientTexts[ctI], sObj.description || '')) {
            matchedSub = sObj; matchedByDesc = true; break;
          }
        }
        if (matchedSub) break;
      }
      if (!matchedSub && tClient && subKeys.length) {
        var bestSub = null, bestDiff = 999999999;
        for (var sIdx2 = 0; sIdx2 < subKeys.length; sIdx2++) {
          var sObj2 = subMap[subKeys[sIdx2]];
          var sDescL = String(sObj2.description || '').toLowerCase();
          if (/handle this gnpa|good feedback from client|review this borderline|dear @sqard|dear @stt|dear @wo/.test(sDescL)) continue;
          var sCre = parseIsoDate_(sObj2.created_utc);
          if (sCre) {
            var diff = (sCre.getTime() - tClient.getTime()) / 1000;
            if (diff >= -60 && diff <= 3600 && Math.abs(diff) < bestDiff) {
              bestDiff = Math.abs(diff); bestSub = sObj2;
            }
          }
        }
        matchedSub = bestSub;
      }

      // Locate QS Assessment Table
      var qsCmt = null, qsSource = '';
      if (matchedSub) {
        for (var scI = 0; scI < matchedSub.comments.length; scI++) {
          var sc = matchedSub.comments[scI];
          if (sc.is_assessment_table || isAssessmentTableComment_(sc.body || '')) {
            qsCmt = sc; qsSource = matchedSub.key; break;
          }
        }
      }
      if (!qsCmt && mainQsCmts.length) {
        qsCmt = mainQsCmts[mainQsCmts.length - 1];
        qsSource = m.key;
      }

      var qsParsed = qsCmt ? parseQsAssessmentTable_(qsCmt.body || '') : null;
      var tQs = qsCmt ? parseIsoDate_(qsCmt.created_utc) : null;

      // Check if an assessment subtask was created after this client comment (within 20m, or caught on 90m re-check)
      var hasSubCreatedForComment = false;
      if (tClient && subKeys.length) {
        for (var sck = 0; sck < subKeys.length; sck++) {
          var sChk = subMap[subKeys[sck]];
          var sChkDescL = String(sChk.description || '').toLowerCase();
          if (/handle this gnpa|good feedback from client|review this borderline|dear @sqard|dear @stt|dear @wo/.test(sChkDescL)) continue;
          var sChkCre = parseIsoDate_(sChk.created_utc);
          if (sChkCre) {
            var sDiffSec = (sChkCre.getTime() - tClient.getTime()) / 1000;
            if (sDiffSec >= -60 && sDiffSec <= NO_REPLY_RECHECK_SEC) {
              hasSubCreatedForComment = true;
              break;
            }
          }
        }
      }

      var caseIdStr = m.key + '#' + threadIdx;

      // METRIC 1: Client Reply (<30m; 21-30m Yellow; >30m Red; Closed w/o Reply OR >=20m w/o subtask OR Manual -> no_action)
      var replyDone = !!(tReply && tClient);
      var isMainClosed = /^(Resolved|Closed|Done|Cancelled)$/.test(m.status || '');
      var replySec = null, replyBucket = 'none';
      var noReplyReason = '', noReplyRechecked = false;
      var replyNoActionNote = '', replyNoActionAtVn = '', replyPrevBucket = '', replyPrevFmt = '';
      var elapsedSinceCl = tClient ? Math.max(0, (refNow.getTime() - tClient.getTime()) / 1000) : 0;
      if (replyDone) {
        replySec = Math.max(0, (tReply.getTime() - tClient.getTime()) / 1000);
        replyBucket = replySec > SLA_CLIENT_REPLY_SEC ? 'over' : 'within';
      } else if (isMainClosed) {
        replySec = null;
        replyBucket = 'no_action';
        noReplyReason = 'closed_no_reply';
        noReplyRechecked = true;
      } else if (elapsedSinceCl >= CLIENT_NO_SUBTASK_CUTOFF_SEC && !hasSubCreatedForComment) {
        // No subtask created within 20m of client comment -> exclude from active/SLA pools, move to No Action + schedule 1x 90m re-check
        replySec = null;
        replyBucket = 'no_action';
        noReplyReason = 'no_subtask_20m';
        noReplyRechecked = elapsedSinceCl >= NO_REPLY_RECHECK_SEC;
        if (elapsedSinceCl < 86400) {
          queueNoReplyRecheck90m_(m.key, firstCl.created_utc);
        }
      } else {
        replySec = elapsedSinceCl;
        if (replySec > SLA_CLIENT_REPLY_SEC) replyBucket = 'over';
        else if (replySec >= WARN_CLIENT_REPLY_SEC) replyBucket = 'warning';
        else replyBucket = 'ongoing';
      }

      var ovReply = noActionMap['client_reply::' + caseIdStr];
      if (ovReply) {
        if (replyBucket !== 'no_action') {
          replyPrevBucket = replyBucket;
          replyPrevFmt = ovReply.prev_fmt || (replySec !== null ? fmtDuration_(replySec) : '');
          replyBucket = 'no_action';
          noReplyReason = 'manual';
        }
        replyNoActionNote = ovReply.reason_note || '';
        replyNoActionAtVn = ovReply.marked_at_vn || '';
      }

      var subKey = matchedSub ? matchedSub.key : '';
      var subStatus = matchedSub ? matchedSub.status : '';

      // METRIC 2: QS Assessment Table (<10m; 7-10m Yellow; >10m Red; COO replied w/o QS table OR Manual -> no_action)
      var qsDone = !!(tQs && tClient);
      var qsWallSec = qsDone
        ? Math.max(0, (tQs.getTime() - tClient.getTime()) / 1000)
        : (tClient ? Math.max(0, (refNow.getTime() - tClient.getTime()) / 1000) : 0);
      var qsTableLogSec = qsParsed ? qsParsed.total_log_sec : null;
      var subDescLow = matchedSub ? String(matchedSub.description || '').toLowerCase() : '';
      var isInternalRev = /handle this gnpa|good feedback from client|review this borderline/.test(subDescLow);
      var isOpenCorrSub = matchedSub && !isInternalRev && (matchedByDesc || !replyDone) &&
        /^(Pending Scheduling|Scheduled for Processing|In Progress|Open|To Do)$/.test(subStatus);
      var needsQs = qsDone || isOpenCorrSub || (!replyDone && /^(Rejected|In Progress|Pending Scheduling|Scheduled for Processing)$/.test(m.status || ''));

      var qsSec = null, qsBucket = 'none';
      var qsNoActionReason = '', qsNoActionNote = '', qsNoActionAtVn = '', qsPrevBucket = '', qsPrevFmt = '';
      if (qsTableLogSec !== null) {
        qsSec = qsTableLogSec;
        qsBucket = qsSec > SLA_QS_TABLE_SEC ? 'over' : 'within';
      } else if (qsDone) {
        qsSec = null; qsBucket = 'none';
      } else if (replyDone && replyBucket !== 'no_action') {
        // Client commented & COO already replied directly without QS Assessment -> No Action (excluded from QS SLA)
        qsSec = null;
        qsBucket = 'no_action';
        qsNoActionReason = 'coo_replied_direct';
      } else if (replyBucket === 'no_action') {
        qsSec = null;
        qsBucket = 'none';
      } else if (needsQs) {
        qsSec = qsWallSec;
        if (qsSec > SLA_QS_TABLE_SEC) qsBucket = 'over';
        else if (qsSec >= WARN_QS_TABLE_SEC) qsBucket = 'warning';
        else qsBucket = 'ongoing';
      }

      var ovQs = noActionMap['qs_assessment::' + caseIdStr];
      if (ovQs) {
        if (qsBucket !== 'no_action') {
          qsPrevBucket = qsBucket;
          qsPrevFmt = ovQs.prev_fmt || (qsSec !== null ? fmtDuration_(qsSec) : '');
          qsBucket = 'no_action';
          qsNoActionReason = 'manual';
        }
        qsNoActionNote = ovQs.reason_note || '';
        qsNoActionAtVn = ovQs.marked_at_vn || '';
      }

      // METRIC 3: Fixing Speed (<7m/o; 5-7m/o Yellow; >7m/o Red; Manual -> no_action)
      var fixDone = false, fixSec = null, fixSpeedSec = null, fixBucket = 'none';
      var fixNoActionReason = '', fixNoActionNote = '', fixNoActionAtVn = '', fixPrevBucket = '', fixPrevFmt = '';
      var totalOutput = null, outputSource = '';
      var subResOslo = '', subResVn = '';
      var inputPath = '', outputPath = '';

      if (matchedSub) {
        var jiraPhotoOut = sumPositiveOutputs_(matchedSub);
        var tSubRes = parseIsoDate_(matchedSub.resolved_utc);
        if (tSubRes) {
          var dr = fmtDualTimes_(tSubRes);
          subResOslo = dr.oslo; subResVn = dr.vn;
        }
        if (tQs) {
          var tQsComp = parseIsoDate_(qsCmt.updated_utc || qsCmt.created_utc) || tQs;
          if (tSubRes && tSubRes.getTime() >= tQsComp.getTime()) {
            if (jiraPhotoOut && jiraPhotoOut > 0) {
              totalOutput = jiraPhotoOut; outputSource = 'jira_fields';
              fixDone = true;
              fixSec = Math.max(0, (tSubRes.getTime() - tQsComp.getTime()) / 1000);
              fixSpeedSec = Math.round((fixSec / totalOutput) * 100) / 100;
              fixBucket = fixSpeedSec > SLA_FIXING_SPEED_SEC ? 'over' : 'within';
            }
          } else if (!/^(Closed|Done|Resolved|Cancelled)$/.test(subStatus)) {
            var estOut = jiraPhotoOut || extractPhotoQuantityFromQs_(qsParsed, matchedSub.summary || '');
            if (estOut && estOut > 0) {
              totalOutput = estOut; outputSource = jiraPhotoOut ? 'jira_fields' : 'qs_est';
              fixDone = false;
              fixSec = Math.max(0, (refNow.getTime() - tQsComp.getTime()) / 1000);
              fixSpeedSec = Math.round((fixSec / totalOutput) * 100) / 100;
              if (fixSpeedSec > SLA_FIXING_SPEED_SEC) fixBucket = 'over';
              else if (fixSpeedSec >= WARN_FIXING_SPEED_SEC) fixBucket = 'warning';
              else fixBucket = 'ongoing';
            }
          }
        }
      }

      var ovFixMain = noActionMap['fixing_speed::' + caseIdStr];
      if (ovFixMain && fixBucket !== 'none') {
        if (fixBucket !== 'no_action') {
          fixPrevBucket = fixBucket;
          fixPrevFmt = ovFixMain.prev_fmt || (fixSpeedSec !== null ? (fmtDuration_(fixSpeedSec) + ' / out') : '');
          fixBucket = 'no_action';
          fixNoActionReason = 'manual';
        }
        fixNoActionNote = ovFixMain.reason_note || '';
        fixNoActionAtVn = ovFixMain.marked_at_vn || '';
      }

      var clientTag = m.client_tag || (matchedSub && matchedSub.client_tag) || '—';
      var snippet = clientCmts.map(function(x) { return x.body || ''; }).join(' ').replace(/\s+/g, ' ').trim().slice(0, 160);

      var caseObj = {
        case_id: caseIdStr,
        task_id: m.key,
        thread_idx: threadIdx,
        subtask_id: subKey || '—',
        subtask_status: subStatus || '—',
        jira_url: cfg.baseUrl + '/browse/' + m.key,
        subtask_url: subKey ? (cfg.baseUrl + '/browse/' + subKey) : '',
        summary: m.summary,
        status: m.status,
        client_tag: clientTag,
        assessment_points: m.assessment_points || 'Unassessed',
        labels: m.labels,
        client_comment_date_vn: clDateVn,
        client_comment_date_oslo: String(firstCl.created_oslo || '').slice(0, 10),
        client_comment_utc: firstCl.created_utc || '',
        client_comment_oslo: firstCl.created_oslo || '',
        client_comment_vn: firstCl.created_vn || '',
        client_comment_author: firstCl.author || '',
        client_comment_snippet: snippet,
        client_comments: clientCmts,
        c_reply_done: replyDone,
        c_reply_utc: replyCmt ? (replyCmt.created_utc || '') : '',
        c_reply_oslo: replyCmt ? (replyCmt.created_oslo || '') : '',
        c_reply_vn: replyCmt ? (replyCmt.created_vn || '') : '',
        c_reply_author: replyCmt ? (replyCmt.author || '') : '',
        c_reply_body: replyCmt ? (replyCmt.body || '') : '',
        reply_sec: replySec !== null ? Math.round(replySec * 10) / 10 : null,
        reply_fmt: replyBucket === 'no_action' ? 'No Action' : (replySec !== null ? fmtDuration_(replySec) : 'No reply'),
        reply_bucket: replyBucket,
        no_reply_reason: noReplyReason,
        no_reply_rechecked: noReplyRechecked,
        reply_no_action_reason: noReplyReason,
        reply_no_action_note: replyNoActionNote,
        reply_no_action_at_vn: replyNoActionAtVn,
        reply_prev_bucket: replyPrevBucket,
        reply_prev_fmt: replyPrevFmt,
        qs_done: qsDone,
        qs_source: qsSource,
        qs_utc: qsCmt ? (qsCmt.created_utc || '') : '',
        qs_oslo: qsCmt ? (qsCmt.created_oslo || '') : '',
        qs_vn: qsCmt ? (qsCmt.created_vn || '') : '',
        qs_author: qsCmt ? (qsCmt.author || '') : 'Pending QS',
        qs_sec: qsSec !== null ? Math.round(qsSec * 10) / 10 : null,
        qs_fmt: qsBucket === 'no_action' ? 'No Action' : (qsSec !== null ? fmtDuration_(qsSec) : '—'),
        qs_wall_sec: Math.round(qsWallSec * 10) / 10,
        qs_wall_fmt: fmtDuration_(qsWallSec),
        qs_bucket: qsBucket,
        qs_no_action_reason: qsNoActionReason,
        qs_no_action_note: qsNoActionNote,
        qs_no_action_at_vn: qsNoActionAtVn,
        qs_prev_bucket: qsPrevBucket,
        qs_prev_fmt: qsPrevFmt,
        qs_table: qsParsed,
        qs_raw_body: qsCmt ? (qsCmt.body || '') : '',
        fix_done: fixDone,
        fix_sec: fixSec !== null ? Math.round(fixSec * 10) / 10 : null,
        fix_fmt: fixSec !== null ? fmtDuration_(fixSec) : '—',
        fix_speed_sec: fixSpeedSec,
        fix_speed_fmt: fixBucket === 'no_action' ? 'No Action' : (fixSpeedSec !== null ? (fmtDuration_(fixSpeedSec) + ' / out') : '—'),
        fix_bucket: fixBucket,
        fix_no_action_reason: fixNoActionReason,
        fix_no_action_note: fixNoActionNote,
        fix_no_action_at_vn: fixNoActionAtVn,
        fix_prev_bucket: fixPrevBucket,
        fix_prev_fmt: fixPrevFmt,
        total_output: totalOutput,
        output_source: outputSource,
        subtask_resolved_oslo: subResOslo,
        subtask_resolved_vn: subResVn,
        input_path: inputPath,
        output_path: outputPath,
        all_comments_count: mComments.length,
        history_count: m.history.length,
        all_comments: mComments,
        history: m.history.slice(-25)
      };

      cases.push(caseObj);
      if (subKey && fixBucket !== 'none') {
        seenSubsForFix[subKey] = true;
        fixingRecords.push(caseObj);
      }
      i = Math.max(i + 1, j);
    }
  }

  // Standalone subtasks with QS Assessment Table in period
  var subAllKeys = Object.keys(subMap);
  for (var skI = 0; skI < subAllKeys.length; skI++) {
    var sk = subAllKeys[skI];
    if (seenSubsForFix[sk]) continue;
    var sObj3 = subMap[sk];
    var qsC = null;
    for (var cI = 0; cI < sObj3.comments.length; cI++) {
      var sc3 = sObj3.comments[cI];
      if (sc3.is_assessment_table || isAssessmentTableComment_(sc3.body || '')) qsC = sc3;
    }
    if (!qsC) continue;
    var qsD = String(qsC.created_vn || '').slice(0, 10);
    if (!(period.start <= qsD && qsD <= period.end)) continue;

    var tQsC = parseIsoDate_(qsC.updated_utc || qsC.created_utc);
    var tRes = parseIsoDate_(sObj3.resolved_utc);
    var qsP = parseQsAssessmentTable_(qsC.body || '');
    var jiraOut3 = sumPositiveOutputs_(sObj3);

    var totOut = null, outSrc = '', fDone = false, fSec = null, fSpd = null, fB = 'none';
    if (tQsC) {
      if (tRes && tRes.getTime() >= tQsC.getTime()) {
        if (jiraOut3 && jiraOut3 > 0) {
          totOut = jiraOut3; outSrc = 'jira_fields';
          fDone = true;
          fSec = Math.max(0, (tRes.getTime() - tQsC.getTime()) / 1000);
          fSpd = Math.round((fSec / totOut) * 100) / 100;
          fB = fSpd > SLA_FIXING_SPEED_SEC ? 'over' : 'within';
        }
      } else if (!/^(Closed|Done|Resolved|Cancelled)$/.test(sObj3.status || '')) {
        var est3 = jiraOut3 || extractPhotoQuantityFromQs_(qsP, sObj3.summary || '');
        if (est3 && est3 > 0) {
          totOut = est3; outSrc = jiraOut3 ? 'jira_fields' : 'qs_est';
          fSec = Math.max(0, (refNow.getTime() - tQsC.getTime()) / 1000);
          fSpd = Math.round((fSec / totOut) * 100) / 100;
          if (fSpd > SLA_FIXING_SPEED_SEC) fB = 'over';
          else if (fSpd >= WARN_FIXING_SPEED_SEC) fB = 'warning';
          else fB = 'ongoing';
        }
      }
    }

    if (fB !== 'none') {
      var parentId = sObj3.linked_keys.filter(function(lk) { return lk.indexOf('IN-') !== 0; })[0] || sk;
      var dr3 = tRes ? fmtDualTimes_(tRes) : { oslo: '', vn: '' };
      var subCid = sk + '#sub';
      var fNoActReason = '', fNoActNote = '', fNoActAtVn = '', fPrevB = '', fPrevFmt = '';
      var ovFixSub = noActionMap['fixing_speed::' + subCid];
      if (ovFixSub) {
        fPrevB = fB;
        fPrevFmt = ovFixSub.prev_fmt || (fSpd !== null ? (fmtDuration_(fSpd) + ' / out') : '');
        fB = 'no_action';
        fNoActReason = 'manual';
        fNoActNote = ovFixSub.reason_note || '';
        fNoActAtVn = ovFixSub.marked_at_vn || '';
      }
      fixingRecords.push({
        case_id: subCid,
        task_id: parentId,
        thread_idx: 1,
        subtask_id: sk,
        subtask_status: sObj3.status || '',
        jira_url: cfg.baseUrl + '/browse/' + parentId,
        subtask_url: cfg.baseUrl + '/browse/' + sk,
        summary: sObj3.summary || '',
        status: sObj3.status || '',
        client_tag: sObj3.client_tag || '—',
        assessment_points: 'Subtask Assessment',
        labels: sObj3.labels || '',
        client_comment_date_vn: qsD,
        client_comment_utc: qsC.created_utc || '',
        client_comment_oslo: qsC.created_oslo || '',
        client_comment_vn: qsC.created_vn || '',
        client_comment_author: qsC.author || '',
        client_comment_snippet: String(sObj3.description || '').slice(0, 140),
        client_comments: [],
        c_reply_done: true,
        c_reply_utc: '', c_reply_oslo: '', c_reply_vn: '', c_reply_author: '', c_reply_body: '',
        reply_sec: null, reply_fmt: '—', reply_bucket: 'none',
        qs_done: true, qs_source: sk,
        qs_utc: qsC.created_utc || '', qs_oslo: qsC.created_oslo || '', qs_vn: qsC.created_vn || '',
        qs_author: qsC.author || '', qs_sec: null, qs_fmt: '—', qs_bucket: 'none',
        qs_table: qsP, qs_raw_body: qsC.body || '',
        fix_done: fDone, fix_sec: fSec !== null ? Math.round(fSec * 10) / 10 : null,
        fix_fmt: fSec !== null ? fmtDuration_(fSec) : '—',
        fix_speed_sec: fSpd,
        fix_speed_fmt: fB === 'no_action' ? 'No Action' : (fSpd !== null ? (fmtDuration_(fSpd) + ' / out') : '—'),
        fix_bucket: fB,
        fix_no_action_reason: fNoActReason,
        fix_no_action_note: fNoActNote,
        fix_no_action_at_vn: fNoActAtVn,
        fix_prev_bucket: fPrevB,
        fix_prev_fmt: fPrevFmt,
        total_output: totOut,
        output_source: outSrc,
        subtask_resolved_oslo: dr3.oslo,
        subtask_resolved_vn: dr3.vn,
        input_path: '', output_path: '',
        all_comments_count: sObj3.comments.length,
        history_count: sObj3.history.length,
        all_comments: sObj3.comments,
        history: sObj3.history.slice(-25)
      });
    }
  }

  // =========================================================================
  // Evaluate AI56 Subtask Cards (04 QC2 Handover, 05 QC Ctrl, 06 Team Dev, 07 QS Dev)
  // Evaluate AI56 Main Task Cards (08 Client Dev, 09 Dev Labels) — ALL VN TIME!
  // =========================================================================
  var todayVnStr = fmtDateTz_(refNow, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  var includesTodayVn = (period.start <= todayVnStr && todayVnStr <= period.end);
  var mainByKey = {};
  for (var mbi = 0; mbi < mainRows.length; mbi++) mainByKey[mainRows[mbi].key] = mainRows[mbi];

  var devRoster = { teams: {}, qss: {} };
  var teamRawSeen = {};
  var qsRawSeen = {};
  var addRosterRaw_ = function(teamN, opRawStr, qcCleanStr, qcRawStr) {
    if (opRawStr && teamN) {
      if (!devRoster.teams[teamN]) devRoster.teams[teamN] = [];
      var tk = teamN + '|' + opRawStr;
      if (!teamRawSeen[tk]) { teamRawSeen[tk] = true; devRoster.teams[teamN].push(opRawStr); }
    }
    if (qcRawStr && qcCleanStr && qcCleanStr !== 'Unassigned') {
      if (!devRoster.qss[qcCleanStr]) devRoster.qss[qcCleanStr] = [];
      var qk = qcCleanStr + '|' + qcRawStr;
      if (!qsRawSeen[qk]) { qsRawSeen[qk] = true; devRoster.qss[qcCleanStr].push(qcRawStr); }
    }
  };

  var subtaskCases = [];
  var subKeysList = Object.keys(subMap);
  for (var si2 = 0; si2 < subKeysList.length; si2++) {
    var sk2 = subKeysList[si2];
    var subR = subMap[sk2];
    if (/^Cancelled$/i.test(subR.status || '') || /^cancel\b/i.test(String(subR.summary || '').trim())) continue;
    var az = analyzeSubtaskForAi56_(subR, refNow);

    var parentKey = '';
    var parentMain = null;
    for (var lki = 0; lki < subR.linked_keys.length; lki++) {
      var lkCandidate = subR.linked_keys[lki];
      if (lkCandidate.indexOf('IN-') !== 0) {
        parentKey = lkCandidate;
        parentMain = mainByKey[lkCandidate] || null;
        break;
      }
    }

    var crDateVn = az.crVn ? az.crVn.slice(0, 10) : '';
    var dlDateVn = az.dlVn ? az.dlVn.slice(0, 10) : '';
    var fqDateVn = az.firstQc2Vn ? az.firstQc2Vn.slice(0, 10) : '';
    var lqDateVn = az.lastQc2Vn ? az.lastQc2Vn.slice(0, 10) : '';
    var inCreated = (crDateVn >= period.start && crDateVn <= period.end);
    var isClosedSub = /^(Closed|Done|Resolved)$/i.test(subR.status || '');

    // Card 04: QC2 Handover SOP (>= 30m before Deadline, requires Responsible Operator per AI56)
    var bDl = 'none', dlDone = false, dlNoActReason = '', dlNoActNote = '', dlNoActAt = '', dlPrevB = '', dlPrevFmt = '';
    var inDlWindow = !!az.opRaw && !!az.dlDt && (
      (dlDateVn >= period.start && dlDateVn <= period.end) ||
      (fqDateVn && fqDateVn >= period.start && fqDateVn <= period.end)
    );
    if (inDlWindow) {
      if (az.firstQc2Dt) {
        dlDone = true;
        bDl = (az.dlGapSec !== null && az.dlGapSec >= SLA_QC2_HANDOVER_SEC) ? 'within' : 'over';
      } else if (isClosedSub) {
        dlDone = true;
        bDl = 'over';
      } else if (az.dlRemSec !== null) {
        if (az.dlRemSec < SLA_QC2_HANDOVER_SEC) bDl = 'over';
        else if (az.dlRemSec < WARN_QC2_HANDOVER_SEC) bDl = 'warning';
        else bDl = 'ongoing';
      }
      var ovDl = noActionMap['qc2_handover::' + sk2];
      if (ovDl && bDl !== 'none') {
        dlPrevB = bDl;
        dlPrevFmt = ovDl.prev_fmt || (az.dlGapSec !== null ? fmtSignedLead_(az.dlGapSec) : 'Not in QC2');
        bDl = 'no_action'; dlNoActReason = 'manual'; dlNoActNote = ovDl.reason_note || ''; dlNoActAt = ovDl.marked_at_vn || '';
      }
    }

    // Card 05: Quality Controller SOP (Finish QC < 30m, requires Responsible Operator per AI56)
    var bCtrl = 'none', ctrlDone = false, ctrlNoActReason = '', ctrlNoActNote = '', ctrlNoActAt = '', ctrlPrevB = '', ctrlPrevFmt = '';
    var hasQc2Activity = (az.qc2Rounds.length > 0 || az.isInQc2Now);
    var ctrlAnchorDate = lqDateVn || fqDateVn || crDateVn;
    var inCtrlWindow = !!az.opRaw && hasQc2Activity && (
      (ctrlAnchorDate >= period.start && ctrlAnchorDate <= period.end) ||
      (az.isInQc2Now && includesTodayVn)
    );
    if (inCtrlWindow) {
      if (az.isInQc2Now) {
        ctrlDone = false;
        if (az.effQc2Sec > SLA_QC2_CTRL_SEC) bCtrl = 'over';
        else if (az.effQc2Sec >= WARN_QC2_CTRL_SEC) bCtrl = 'warning';
        else bCtrl = 'ongoing';
      } else {
        ctrlDone = true;
        bCtrl = (az.effQc2Sec > SLA_QC2_CTRL_SEC) ? 'over' : 'within';
      }
      var ovCtrl = noActionMap['qc2_controller::' + sk2];
      if (ovCtrl && bCtrl !== 'none') {
        ctrlPrevB = bCtrl;
        ctrlPrevFmt = ovCtrl.prev_fmt || fmtDuration_(az.effQc2Sec);
        bCtrl = 'no_action'; ctrlNoActReason = 'manual'; ctrlNoActNote = ovCtrl.reason_note || ''; ctrlNoActAt = ovCtrl.marked_at_vn || '';
      }
    }

    // Card 06 / 07 Subtask Deviations (Team & QS Matrix: requires Responsible Operator; QS Matrix requires both Op & QC per AI56)
    var bTeam = 'none', teamNoActReason = '', teamNoActNote = '', teamNoActAt = '', teamPrevB = '', teamPrevFmt = '';
    if (inCreated && az.opRaw) {
      if (az.isCppDev) bTeam = 'over';
      else if (az.rejectTotal > 0 || /for review/i.test(subR.status || '')) bTeam = 'warning';
      else if (isClosedSub || az.qc2Rounds.length > 0 || az.cppVal !== null) bTeam = 'within';
      else bTeam = 'ongoing';
      var ovTeam = noActionMap['quality_deviation::' + sk2] || noActionMap['team_dev::' + sk2];
      if (ovTeam) {
        teamPrevB = bTeam; teamPrevFmt = ovTeam.prev_fmt || (az.cppVal !== null ? ('CPP ' + az.cppVal) : subR.status);
        bTeam = 'no_action'; teamNoActReason = 'manual'; teamNoActNote = ovTeam.reason_note || ''; teamNoActAt = ovTeam.marked_at_vn || '';
      }
    }

    var bQsDev = 'none', qsdNoActReason = '', qsdNoActNote = '', qsdNoActAt = '', qsdPrevB = '', qsdPrevFmt = '';
    if (inCreated && az.opRaw && az.qcConfirmedRaw) {
      addRosterRaw_(az.team, az.opRaw, cleanOperatorShortName_(az.qcConfirmedRaw), az.qcConfirmedRaw);
      if (az.isCppDev) bQsDev = 'over';
      else if (az.isSkipped12s || az.rejectTotal > 0) bQsDev = 'warning';
      else if (isClosedSub || az.qc2Rounds.length > 0) bQsDev = 'within';
      else bQsDev = 'ongoing';
      var ovQsDev = noActionMap['quality_deviation::' + sk2] || noActionMap['qs_dev::' + sk2];
      if (ovQsDev) {
        qsdPrevB = bQsDev; qsdPrevFmt = ovQsDev.prev_fmt || (az.cppVal !== null ? ('CPP ' + az.cppVal) : subR.status);
        bQsDev = 'no_action'; qsdNoActReason = 'manual'; qsdNoActNote = ovQsDev.reason_note || ''; qsdNoActAt = ovQsDev.marked_at_vn || '';
      }
    } else if (inCreated && az.opRaw) {
      addRosterRaw_(az.team, az.opRaw, '', '');
    }

    if (bDl === 'none' && bCtrl === 'none' && bTeam === 'none' && bQsDev === 'none') continue;

    var clientDisplay = String(subR.client_tag || (parentMain && resolveMainClientName_(parentMain)) || subR.client_name || '—').trim() || '—';
    var isFlagged = (bDl === 'over' || bDl === 'warning' || bDl === 'ongoing' || bDl === 'no_action' ||
                     bCtrl === 'over' || bCtrl === 'warning' || bCtrl === 'ongoing' || bCtrl === 'no_action' ||
                     bTeam === 'over' || bTeam === 'warning' || bTeam === 'no_action' ||
                     bQsDev === 'over' || bQsDev === 'warning' || bQsDev === 'no_action');

    // Compact sparse payload object so Month (1700+ subtasks) fits comfortably inside GAS RAM Cache!
    var scObj = {
      case_id: sk2,
      subtask_id: sk2,
      task_id: parentKey || sk2,
      summary: isFlagged ? String(subR.summary || '').slice(0, 120) : String(subR.summary || '').slice(0, 50),
      status: subR.status || '',
      client_tag: clientDisplay,
      operator: az.opClean,
      team: az.team,
      quality_controller: az.qcClean,
      created_date_vn: crDateVn,
      qc2_dl_bucket: bDl,
      qc2_ctrl_bucket: bCtrl,
      team_dev_bucket: bTeam,
      qs_dev_bucket: bQsDev
    };
    if (az.qcIsTemp) scObj.qc_is_temp = true;
    if (isFlagged && parentMain && (bTeam === 'over' || bTeam === 'no_action' || bQsDev === 'over' || bQsDev === 'no_action')) {
      var subParentRej = pickClientRejectionComments_(parentMain);
      if (subParentRej.snippet) scObj.client_comment_snippet = subParentRej.snippet;
    }
    if (subR.labels) scObj.labels = subR.labels;
    if (az.cppVal !== null) scObj.cpp = az.cppVal;
    if (az.isCppDev) scObj.is_cpp_dev = true;
    if (az.photosTot > 0) scObj.photos_total = az.photosTot;
    if (az.rejectTotal > 0) scObj.reject_count = az.rejectTotal;
    if (az.crVn) scObj.created_vn = az.crVn;
    if (bDl !== 'none') {
      scObj.qc2_dl_done = dlDone;
      scObj.qc2_dl_fmt = bDl === 'no_action' ? 'No Action' : (az.firstQc2Dt ? fmtSignedLead_(az.dlGapSec) : (az.dlRemSec !== null ? (az.dlRemSec >= 0 ? (fmtDuration_(az.dlRemSec) + ' to DL') : ('Late ' + fmtDuration_(Math.abs(az.dlRemSec)))) : 'No QC2'));
      if (az.dlVn) scObj.deadline_vn = az.dlVn;
      if (az.firstQc2Vn) scObj.first_qc2_vn = az.firstQc2Vn;
      if (az.dlGapSec !== null) scObj.qc2_dl_gap_sec = az.dlGapSec;
      if (!dlDone && az.dlRemSec !== null) {
        scObj.qc2_dl_rem_sec = az.dlRemSec;
        if (az.dlUtc) scObj.deadline_utc = az.dlUtc;
      }
    }
    if (bCtrl !== 'none' || az.secPerPhoto !== null || az.isSkipped12s) {
      if (bCtrl !== 'none') {
        scObj.qc2_ctrl_done = ctrlDone;
        scObj.qc2_ctrl_sec = az.effQc2Sec;
        scObj.qc2_ctrl_fmt = bCtrl === 'no_action' ? 'No Action' : (az.effQc2Sec > 0 ? fmtDuration_(az.effQc2Sec) : '0s');
        scObj.qc2_active_fmt = az.effActiveSec > 0 ? fmtDuration_(az.effActiveSec) : '0s';
        scObj.qc2_wait_fmt = az.effWaitSec > 0 ? fmtDuration_(az.effWaitSec) : '0s';
        scObj.qc2_rounds_count = az.qc2Rounds.length;
        if (az.lastQc2Vn) scObj.last_qc2_vn = az.lastQc2Vn;
        if (az.isInQc2Now) scObj.is_in_qc2_now = true;
      }
      if (az.secPerPhoto !== null) scObj.qc2_sec_per_photo = az.secPerPhoto;
      if (az.isSkipped12s) scObj.qc2_skipped_12s = true;
      if (isFlagged && az.qc2Rounds.length && bCtrl !== 'within') scObj.qc2_rounds = az.qc2Rounds;
    }
    if (dlNoActReason) { scObj.qc2_dl_no_action_reason = dlNoActReason; scObj.qc2_dl_no_action_note = dlNoActNote; scObj.qc2_dl_no_action_at_vn = dlNoActAt; scObj.qc2_dl_prev_bucket = dlPrevB; scObj.qc2_dl_prev_fmt = dlPrevFmt; }
    if (ctrlNoActReason) { scObj.qc2_ctrl_no_action_reason = ctrlNoActReason; scObj.qc2_ctrl_no_action_note = ctrlNoActNote; scObj.qc2_ctrl_no_action_at_vn = ctrlNoActAt; scObj.qc2_ctrl_prev_bucket = ctrlPrevB; scObj.qc2_ctrl_prev_fmt = ctrlPrevFmt; }
    if (teamNoActReason) { scObj.team_dev_no_action_reason = teamNoActReason; scObj.team_dev_no_action_note = teamNoActNote; scObj.team_dev_no_action_at_vn = teamNoActAt; scObj.team_dev_prev_bucket = teamPrevB; scObj.team_dev_prev_fmt = teamPrevFmt; }
    if (qsdNoActReason) { scObj.qs_dev_no_action_reason = qsdNoActReason; scObj.qs_dev_no_action_note = qsdNoActNote; scObj.qs_dev_no_action_at_vn = qsdNoActAt; scObj.qs_dev_prev_bucket = qsdPrevB; scObj.qs_dev_prev_fmt = qsdPrevFmt; }
    subtaskCases.push(scObj);
  }

  // Main Task Deviation Card (06 Company Deviation — VN created date)
  var clientNormMap = {};
  for (var cni = 0; cni < mainRows.length; cni++) {
    var directCli = resolveMainClientName_(mainRows[cni]);
    if (directCli) {
      var cNorm = directCli.toLowerCase().replace(/[\s\-_]+/g, '');
      if (!clientNormMap[cNorm] || directCli.indexOf('-') >= 0) {
        clientNormMap[cNorm] = directCli;
      }
    }
  }
  var mainCases = [];
  for (var mi2 = 0; mi2 < mainRows.length; mi2++) {
    var m2 = mainRows[mi2];
    if (/^Cancelled$/i.test(m2.status || '')) continue;
    var mCrDt = parseIsoDate_(m2.created_utc);
    var mCrVn = mCrDt ? fmtDualTimes_(mCrDt).vn : '';
    var mCrDate = mCrVn ? mCrVn.slice(0, 10) : '';
    if (!(period.start <= mCrDate && mCrDate <= period.end)) continue;

    var linkSubKeys = (m2.linked_keys || []).filter(function(lk) { return lk.indexOf('IN-') === 0; });
    var clientNm = resolveMainClientName_(m2);
    if (!clientNm && linkSubKeys.length) {
      for (var lci = 0; lci < linkSubKeys.length; lci++) {
        var subForCli = subMap[linkSubKeys[lci]];
        var subCli = resolveMainClientName_(subForCli);
        if (subCli) {
          var subNorm = subCli.toLowerCase().replace(/[\s\-_]+/g, '');
          clientNm = clientNormMap[subNorm] || (subCli.indexOf(' ') >= 0 ? subCli.replace(/\s+/g, '-') : subCli);
          break;
        }
      }
    }
    if (!clientNm) clientNm = 'Unassigned Client';
    var isDevM = isMainAssessmentDeviation_(m2.assessment_points);
    var isBordM = !isDevM && isMainAssessmentBorderline_(m2.assessment_points);
    var isClosedM = /^(Closed|Done|Resolved)$/i.test(m2.status || '');
    var rawLbls = String(m2.labels || '').split(',').map(function(x) { return x.trim(); }).filter(function(x) { return !!x; });

    // Main Task Assignment Card: Red = Deviation, Yellow = Borderline, Green = No Deviation & No Borderline (no Blue Open)
    var bCli = isDevM ? 'over' : (isBordM ? 'warning' : 'within');
    var cliNoActReason = '', cliNoActNote = '', cliNoActAt = '', cliPrevB = '', cliPrevFmt = '';
    var ovCli = noActionMap['quality_deviation::' + m2.key] || noActionMap['client_dev::' + m2.key];
    if (ovCli) {
      cliPrevB = bCli; cliPrevFmt = ovCli.prev_fmt || (isDevM ? 'Deviation' : (m2.assessment_points || m2.status));
      bCli = 'no_action'; cliNoActReason = 'manual'; cliNoActNote = ovCli.reason_note || ''; cliNoActAt = ovCli.marked_at_vn || '';
    }

    var bLbl = isDevM ? (rawLbls.length ? 'over' : 'warning') : ((isClosedM || m2.assessment_points) ? 'within' : 'ongoing');
    var lblNoActReason = '', lblNoActNote = '', lblNoActAt = '', lblPrevB = '', lblPrevFmt = '';
    var ovLbl = noActionMap['quality_deviation::' + m2.key] || noActionMap['dev_labels::' + m2.key];
    if (ovLbl) {
      lblPrevB = bLbl; lblPrevFmt = ovLbl.prev_fmt || (rawLbls.join(', ') || 'No label');
      bLbl = 'no_action'; lblNoActReason = 'manual'; lblNoActNote = ovLbl.reason_note || ''; lblNoActAt = ovLbl.marked_at_vn || '';
    }

    var linkedTeam = '', linkedOp = '', linkedQs = '';
    if (linkSubKeys.length && subMap[linkSubKeys[0]]) {
      var lsR = subMap[linkSubKeys[0]];
      linkedOp = lsR.responsible_operator ? cleanOperatorShortName_(lsR.responsible_operator) : '';
      linkedQs = lsR.quality_controller ? cleanOperatorShortName_(lsR.quality_controller) : '';
      linkedTeam = resolveProductionTeam_(lsR.responsible_operator, lsR.quality_controller, lsR.summary);
    }

    var mFlag = (bCli === 'over' || bCli === 'warning' || bCli === 'no_action' || bLbl === 'over' || bLbl === 'warning' || bLbl === 'no_action');
    var mcObj = {
      case_id: m2.key,
      task_id: m2.key,
      summary: mFlag ? String(m2.summary || '').slice(0, 120) : String(m2.summary || '').slice(0, 48),
      status: m2.status || '',
      client_tag: clientNm,
      assessment_points: m2.assessment_points || 'Unassessed',
      created_date_vn: mCrDate,
      client_dev_bucket: bCli,
      label_dev_bucket: bLbl
    };
    if (linkSubKeys[0]) mcObj.subtask_id = linkSubKeys[0];
    if (m2.labels) mcObj.labels = m2.labels;
    if (rawLbls.length) mcObj.labels_arr = rawLbls;
    if (isDevM) mcObj.is_deviation = true;
    if (linkedTeam) mcObj.team = linkedTeam;
    if (linkedOp) mcObj.operator = linkedOp;
    if (linkedQs) mcObj.quality_controller = linkedQs;
    if (mCrVn) mcObj.created_vn = mCrVn;
    if (mFlag) {
      var cliRej = pickClientRejectionComments_(m2);
      if (cliRej.snippet) mcObj.client_comment_snippet = cliRej.snippet;
      if (cliRej.comments.length) mcObj.client_comments = cliRej.comments;
    }
    if (cliNoActReason) { mcObj.client_dev_no_action_reason = cliNoActReason; mcObj.client_dev_no_action_note = cliNoActNote; mcObj.client_dev_no_action_at_vn = cliNoActAt; mcObj.client_dev_prev_bucket = cliPrevB; mcObj.client_dev_prev_fmt = cliPrevFmt; }
    if (lblNoActReason) { mcObj.label_dev_no_action_reason = lblNoActReason; mcObj.label_dev_no_action_note = lblNoActNote; mcObj.label_dev_no_action_at_vn = lblNoActAt; mcObj.label_dev_prev_bucket = lblPrevB; mcObj.label_dev_prev_fmt = lblPrevFmt; }
    mainCases.push(mcObj);
  }

  // Aggregate Cards (01-09)
  var countB = function(arr, field, b) {
    var nCnt = 0;
    for (var x = 0; x < arr.length; x++) if (arr[x][field] === b) nCnt++;
    return nCnt;
  };
  var avgVals = function(vals) {
    if (!vals.length) return null;
    var sum = 0;
    for (var x = 0; x < vals.length; x++) sum += vals[x];
    return sum / vals.length;
  };
  var calcPctLight = function(withinCnt, overCnt, openBreachCnt) {
    var comp = withinCnt + overCnt;
    var pct = comp > 0 ? Math.round((100 * withinCnt) / comp) : (openBreachCnt > 0 ? 0 : 100);
    var light = pct >= 90 ? 'green' : (pct >= 80 ? 'amber' : 'red');
    return { pct: pct, light: light };
  };

  var rOver = countB(cases, 'reply_bucket', 'over');
  var rWarn = countB(cases, 'reply_bucket', 'warning');
  var rWithin = countB(cases, 'reply_bucket', 'within');
  var rOngoing = countB(cases, 'reply_bucket', 'ongoing');
  var rNoAction = countB(cases, 'reply_bucket', 'no_action');
  var rDoneVals = cases.filter(function(c) { return c.c_reply_done && (c.reply_bucket === 'over' || c.reply_bucket === 'within') && c.reply_sec !== null; }).map(function(c) { return c.reply_sec; });
  var rAvg = avgVals(rDoneVals);
  var rOpenBreach = cases.filter(function(c) { return c.reply_bucket === 'over' && !c.c_reply_done; }).length;
  var rPL = calcPctLight(rWithin, rOver, rOpenBreach);

  var qOver = countB(cases, 'qs_bucket', 'over');
  var qWarn = countB(cases, 'qs_bucket', 'warning');
  var qWithin = countB(cases, 'qs_bucket', 'within');
  var qOngoing = countB(cases, 'qs_bucket', 'ongoing');
  var qNoAction = countB(cases, 'qs_bucket', 'no_action');
  var qDoneVals = cases.filter(function(c) { return c.qs_done && (c.qs_bucket === 'over' || c.qs_bucket === 'within') && c.qs_sec !== null; }).map(function(c) { return c.qs_sec; });
  var qAvg = avgVals(qDoneVals);
  var qOpenBreach = cases.filter(function(c) { return c.qs_bucket === 'over' && !c.qs_done; }).length;
  var qPL = calcPctLight(qWithin, qOver, qOpenBreach);

  var fOver = countB(fixingRecords, 'fix_bucket', 'over');
  var fWarn = countB(fixingRecords, 'fix_bucket', 'warning');
  var fWithin = countB(fixingRecords, 'fix_bucket', 'within');
  var fOngoing = countB(fixingRecords, 'fix_bucket', 'ongoing');
  var fNoAction = countB(fixingRecords, 'fix_bucket', 'no_action');
  var fDoneVals = fixingRecords.filter(function(c) { return c.fix_done && (c.fix_bucket === 'over' || c.fix_bucket === 'within') && c.fix_speed_sec !== null; }).map(function(c) { return c.fix_speed_sec; });
  var fAvg = avgVals(fDoneVals);
  var fOpenBreach = fixingRecords.filter(function(c) { return c.fix_bucket === 'over' && !c.fix_done; }).length;
  var fPL = calcPctLight(fWithin, fOver, fOpenBreach);

  // 04 QC2 Handover SOP
  var dlCases = subtaskCases.filter(function(c) { return c.qc2_dl_bucket !== 'none'; });
  var dlOver = countB(dlCases, 'qc2_dl_bucket', 'over');
  var dlWarn = countB(dlCases, 'qc2_dl_bucket', 'warning');
  var dlWithin = countB(dlCases, 'qc2_dl_bucket', 'within');
  var dlOngoing = countB(dlCases, 'qc2_dl_bucket', 'ongoing');
  var dlNoAct = countB(dlCases, 'qc2_dl_bucket', 'no_action');
  var dlDoneVals = dlCases.filter(function(c) { return c.qc2_dl_done && (c.qc2_dl_bucket === 'over' || c.qc2_dl_bucket === 'within') && typeof c.qc2_dl_gap_sec === 'number' && !isNaN(c.qc2_dl_gap_sec); }).map(function(c) { return c.qc2_dl_gap_sec; });
  var dlAvg = avgVals(dlDoneVals);
  var dlOpenBreach = dlCases.filter(function(c) { return c.qc2_dl_bucket === 'over' && !c.qc2_dl_done; }).length;
  var dlPL = calcPctLight(dlWithin, dlOver, dlOpenBreach);
  var dlTeamMap = {};
  for (var dti = 0; dti < dlCases.length; dti++) {
    var dtc = dlCases[dti];
    if (dtc.qc2_dl_bucket === 'no_action') continue;
    var tmK = dtc.team || 'Other';
    if (!dlTeamMap[tmK]) dlTeamMap[tmK] = { key: tmK, label: tmK, total: 0, bad: 0, warn: 0 };
    dlTeamMap[tmK].total++;
    if (dtc.qc2_dl_bucket === 'over') dlTeamMap[tmK].bad++;
    if (dtc.qc2_dl_bucket === 'warning') dlTeamMap[tmK].warn++;
  }
  var dlBreakdown = Object.keys(dlTeamMap).map(function(k) { return dlTeamMap[k]; }).sort(function(a, b) { return (b.bad - a.bad) || (b.warn - a.warn) || (b.total - a.total); });

  // 05 Quality Controller SOP
  var ctCases = subtaskCases.filter(function(c) { return c.qc2_ctrl_bucket !== 'none'; });
  var ctOver = countB(ctCases, 'qc2_ctrl_bucket', 'over');
  var ctWarn = countB(ctCases, 'qc2_ctrl_bucket', 'warning');
  var ctWithin = countB(ctCases, 'qc2_ctrl_bucket', 'within');
  var ctOngoing = countB(ctCases, 'qc2_ctrl_bucket', 'ongoing');
  var ctNoAct = countB(ctCases, 'qc2_ctrl_bucket', 'no_action');
  var ctDoneVals = ctCases.filter(function(c) { return c.qc2_ctrl_done && (c.qc2_ctrl_bucket === 'over' || c.qc2_ctrl_bucket === 'within') && c.qc2_ctrl_sec > 0; }).map(function(c) { return c.qc2_ctrl_sec; });
  var ctAvg = avgVals(ctDoneVals);
  var ctOpenBreach = ctCases.filter(function(c) { return c.qc2_ctrl_bucket === 'over' && !c.qc2_ctrl_done; }).length;
  var ctSkipped = ctCases.filter(function(c) { return c.qc2_ctrl_bucket !== 'no_action' && c.qc2_skipped_12s; }).length;
  var ctPL = calcPctLight(ctWithin, ctOver, ctOpenBreach);
  var ctQsMap = {};
  for (var cti = 0; cti < ctCases.length; cti++) {
    var ctc = ctCases[cti];
    if (ctc.qc2_ctrl_bucket === 'no_action') continue;
    var qk = ctc.quality_controller || 'Unassigned';
    if (!ctQsMap[qk]) ctQsMap[qk] = { key: qk, label: qk, team: ctc.team, total: 0, bad: 0, skipped: 0, sum_sec: 0, done_cnt: 0 };
    ctQsMap[qk].total++;
    if (ctc.qc2_ctrl_bucket === 'over') ctQsMap[qk].bad++;
    if (ctc.qc2_skipped_12s) ctQsMap[qk].skipped++;
    if (ctc.qc2_ctrl_done && ctc.qc2_ctrl_sec > 0) { ctQsMap[qk].sum_sec += ctc.qc2_ctrl_sec; ctQsMap[qk].done_cnt++; }
  }
  var ctBreakdown = Object.keys(ctQsMap).map(function(k) {
    var x = ctQsMap[k];
    x.avg_fmt = x.done_cnt ? fmtDuration_(x.sum_sec / x.done_cnt) : '—';
    return x;
  }).sort(function(a, b) { return (b.bad - a.bad) || (b.skipped - a.skipped) || (b.total - a.total); });

  // 06 Team Deviation
  var tdCases = subtaskCases.filter(function(c) { return c.team_dev_bucket !== 'none'; });
  var tdOver = countB(tdCases, 'team_dev_bucket', 'over');
  var tdWarn = countB(tdCases, 'team_dev_bucket', 'warning');
  var tdWithin = countB(tdCases, 'team_dev_bucket', 'within');
  var tdOngoing = countB(tdCases, 'team_dev_bucket', 'ongoing');
  var tdNoAct = countB(tdCases, 'team_dev_bucket', 'no_action');
  var tdActiveTotal = tdOver + tdWarn + tdWithin + tdOngoing;
  var tdPct = tdActiveTotal > 0 ? Math.round((tdOver / tdActiveTotal) * 1000) / 10 : 0;
  var tdMap = {};
  for (var tdi = 0; tdi < tdCases.length; tdi++) {
    var tdc = tdCases[tdi];
    if (tdc.team_dev_bucket === 'no_action') continue;
    var tmk = tdc.team || 'Other';
    if (!tdMap[tmk]) tdMap[tmk] = { key: tmk, label: tmk, total: 0, dev: 0, warn: 0 };
    tdMap[tmk].total++;
    if (tdc.team_dev_bucket === 'over') tdMap[tmk].dev++;
    if (tdc.team_dev_bucket === 'warning') tdMap[tmk].warn++;
  }
  var tdBreakdown = Object.keys(tdMap).map(function(k) {
    var x = tdMap[k];
    x.rate = x.total > 0 ? Math.round((x.dev / x.total) * 1000) / 10 : 0;
    return x;
  }).sort(function(a, b) { return (b.rate - a.rate) || (b.dev - a.dev) || (b.total - a.total); });
  var tdTop = tdBreakdown.length && tdBreakdown[0].dev > 0 ? (tdBreakdown[0].label + ': ' + tdBreakdown[0].rate + '%') : '0% Dev';

  // 07 QS Deviation
  var qdCases = subtaskCases.filter(function(c) { return c.qs_dev_bucket !== 'none'; });
  var qdOver = countB(qdCases, 'qs_dev_bucket', 'over');
  var qdWarn = countB(qdCases, 'qs_dev_bucket', 'warning');
  var qdWithin = countB(qdCases, 'qs_dev_bucket', 'within');
  var qdOngoing = countB(qdCases, 'qs_dev_bucket', 'ongoing');
  var qdNoAct = countB(qdCases, 'qs_dev_bucket', 'no_action');
  var qdActiveTotal = qdOver + qdWarn + qdWithin + qdOngoing;
  var qdPct = qdActiveTotal > 0 ? Math.round((qdOver / qdActiveTotal) * 1000) / 10 : 0;
  var qdMap = {};
  for (var qdi = 0; qdi < qdCases.length; qdi++) {
    var qdc = qdCases[qdi];
    if (qdc.qs_dev_bucket === 'no_action') continue;
    var qsk = qdc.quality_controller || 'Unassigned';
    if (!qdMap[qsk]) qdMap[qsk] = { key: qsk, label: qsk, team: qdc.team, total: 0, dev: 0, skipped: 0 };
    qdMap[qsk].total++;
    if (qdc.qs_dev_bucket === 'over') qdMap[qsk].dev++;
    if (qdc.qc2_skipped_12s) qdMap[qsk].skipped++;
  }
  var qdBreakdown = Object.keys(qdMap).map(function(k) {
    var x = qdMap[k];
    x.rate = x.total > 0 ? Math.round((x.dev / x.total) * 1000) / 10 : 0;
    return x;
  }).sort(function(a, b) { return (b.dev - a.dev) || (b.rate - a.rate) || (b.skipped - a.skipped) || (b.total - a.total); });
  var qdTop = qdBreakdown.length && qdBreakdown[0].dev > 0 ? (qdBreakdown[0].label + ': ' + qdBreakdown[0].dev + '/' + qdBreakdown[0].total) : '0% Dev';

  // 08 Client Deviation
  var cdOver = countB(mainCases, 'client_dev_bucket', 'over');
  var cdWarn = countB(mainCases, 'client_dev_bucket', 'warning');
  var cdWithin = countB(mainCases, 'client_dev_bucket', 'within');
  var cdOngoing = countB(mainCases, 'client_dev_bucket', 'ongoing');
  var cdNoAct = countB(mainCases, 'client_dev_bucket', 'no_action');
  var cdActiveTotal = cdOver + cdWarn + cdWithin + cdOngoing;
  var cdPct = cdActiveTotal > 0 ? Math.round((cdOver / cdActiveTotal) * 1000) / 10 : 0;
  var cdMap = {};
  for (var cdi = 0; cdi < mainCases.length; cdi++) {
    var cdc = mainCases[cdi];
    if (cdc.client_dev_bucket === 'no_action') continue;
    var clk = cdc.client_tag || 'Unassigned Client';
    if (!cdMap[clk]) cdMap[clk] = { key: clk, label: clk, total: 0, dev: 0 };
    cdMap[clk].total++;
    if (cdc.client_dev_bucket === 'over') cdMap[clk].dev++;
  }
  var cdBreakdown = Object.keys(cdMap).map(function(k) {
    var x = cdMap[k];
    x.rate = x.total > 0 ? Math.round((x.dev / x.total) * 1000) / 10 : 0;
    return x;
  }).sort(function(a, b) { return (b.dev - a.dev) || (b.rate - a.rate) || (b.total - a.total); });
  var cdTop = cdBreakdown.length && cdBreakdown[0].dev > 0 ? (cdBreakdown[0].label + ' (' + cdBreakdown[0].dev + ')') : '0 Dev';

  // 09 Deviation Labels summary (excluding non-deviation operational labels per AI56)
  var ldOver = countB(mainCases, 'label_dev_bucket', 'over');
  var ldWarn = countB(mainCases, 'label_dev_bucket', 'warning');
  var ldWithin = countB(mainCases, 'label_dev_bucket', 'within');
  var ldOngoing = countB(mainCases, 'label_dev_bucket', 'ongoing');
  var ldNoAct = countB(mainCases, 'label_dev_bucket', 'no_action');
  var ldActiveTotal = ldOver + ldWarn + ldWithin + ldOngoing;
  var ldDevTotal = ldOver + ldWarn;
  var ldPct = ldActiveTotal > 0 ? Math.round((ldDevTotal / ldActiveTotal) * 1000) / 10 : 0;
  var ldMap = {};
  for (var ldi = 0; ldi < mainCases.length; ldi++) {
    var ldc = mainCases[ldi];
    if (ldc.label_dev_bucket !== 'over' && ldc.label_dev_bucket !== 'warning') continue;
    var lblList = (ldc.labels_arr && ldc.labels_arr.length) ? ldc.labels_arr : [];
    for (var li2 = 0; li2 < lblList.length; li2++) {
      var lk2 = lblList[li2];
      if (!lk2 || EXCLUDED_DEV_LABELS_[lk2.toLowerCase()]) continue;
      if (!ldMap[lk2]) ldMap[lk2] = { key: lk2, label: lk2, dev: 0, total: 0 };
      ldMap[lk2].dev++;
      ldMap[lk2].total++;
    }
  }
  var ldBreakdown = Object.keys(ldMap).map(function(k) { return ldMap[k]; }).sort(function(a, b) { return (b.dev - a.dev) || a.label.localeCompare(b.label); });
  var ldTop = ldBreakdown.length ? (ldBreakdown[0].label + ' (' + ldBreakdown[0].dev + ')') : '0 Labels';

  var dlLeadStr = dlAvg !== null ? fmtSignedLead_(dlAvg) : 'No handovers';
  var cards = [
    {
      id: 'client_reply', group: 'sop', title: 'Client Comment Reply', target_label: '< 30 min',
      sla_sec: SLA_CLIENT_REPLY_SEC, warn_sec: WARN_CLIENT_REPLY_SEC, unit: '',
      avg_sec: rAvg !== null ? Math.round(rAvg * 10) / 10 : null,
      avg_fmt: rAvg !== null ? fmtDuration_(rAvg) : 'No replies yet',
      compliance_pct: rPL.pct, light: rPL.light,
      over_label: '> 30m', warning_label: 'At Risk (21–30m)', within_label: '≤ 30m', ongoing_label: 'On-going',
      over_count: rOver, warning_count: rWarn, within_count: rWithin, ongoing_count: rOngoing,
      no_action_count: rNoAction, ongoing_breach: rOpenBreach,
      total_count: rOver + rWarn + rWithin + rOngoing,
      subtitle: 'Avg of ' + rDoneVals.length + ' replied comments'
    },
    {
      id: 'qs_assessment', group: 'sop', title: 'QS Assessment Table', target_label: '< 10 min',
      sla_sec: SLA_QS_TABLE_SEC, warn_sec: WARN_QS_TABLE_SEC, unit: '',
      avg_sec: qAvg !== null ? Math.round(qAvg * 10) / 10 : null,
      avg_fmt: qAvg !== null ? fmtDuration_(qAvg) : 'No tables yet',
      compliance_pct: qPL.pct, light: qPL.light,
      over_label: '> 10m', warning_label: 'At Risk (7–10m)', within_label: '≤ 10m', ongoing_label: 'On-going',
      over_count: qOver, warning_count: qWarn, within_count: qWithin, ongoing_count: qOngoing,
      no_action_count: qNoAction, ongoing_breach: qOpenBreach,
      total_count: qOver + qWarn + qWithin + qOngoing,
      subtitle: 'Avg of ' + qDoneVals.length + ' logged assessment tables'
    },
    {
      id: 'fixing_speed', group: 'sop', title: 'Fixing Speed', target_label: '< 7 min / out',
      sla_sec: SLA_FIXING_SPEED_SEC, warn_sec: WARN_FIXING_SPEED_SEC, unit: '/out',
      avg_sec: fAvg !== null ? Math.round(fAvg * 10) / 10 : null,
      avg_fmt: fAvg !== null ? (fmtDuration_(fAvg) + '/o') : 'No closed fix',
      compliance_pct: fPL.pct, light: fPL.light,
      over_label: '> 7m/o', warning_label: 'At Risk (5–7m/o)', within_label: '≤ 7m/o', ongoing_label: 'On-going',
      over_count: fOver, warning_count: fWarn, within_count: fWithin, ongoing_count: fOngoing,
      no_action_count: fNoAction, ongoing_breach: fOpenBreach,
      total_count: fOver + fWarn + fWithin + fOngoing,
      subtitle: 'Avg per output (' + fDoneVals.length + ' closed subtasks)'
    },
    {
      id: 'qc2_handover', group: 'sop', title: 'QC2 Handover SOP', target_label: '≥ 30m before DL',
      sla_sec: SLA_QC2_HANDOVER_SEC, warn_sec: WARN_QC2_HANDOVER_SEC, unit: '',
      avg_sec: dlAvg !== null ? Math.round(dlAvg * 10) / 10 : null,
      avg_fmt: dlLeadStr,
      compliance_pct: dlPL.pct, light: dlPL.light,
      over_label: '< 30m', warning_label: 'At Risk (30–60m to DL)', within_label: '≥ 30m', ongoing_label: 'WIP',
      over_count: dlOver, warning_count: dlWarn, within_count: dlWithin, ongoing_count: dlOngoing,
      no_action_count: dlNoAct, ongoing_breach: dlOpenBreach,
      total_count: dlOver + dlWarn + dlWithin + dlOngoing,
      subtitle: dlAvg !== null ? ('Send QC2 average ' + dlLeadStr) : (dlDoneVals.length + ' QC2 handovers'),
      breakdown_type: 'team', breakdown: dlBreakdown
    },
    {
      id: 'qc2_controller', group: 'sop', title: 'Quality Controller SOP', target_label: '< 30 min',
      sla_sec: SLA_QC2_CTRL_SEC, warn_sec: WARN_QC2_CTRL_SEC, unit: '',
      avg_sec: ctAvg !== null ? Math.round(ctAvg * 10) / 10 : null,
      avg_fmt: ctAvg !== null ? fmtDuration_(ctAvg) : 'No finished QC2',
      compliance_pct: ctPL.pct, light: ctPL.light,
      over_label: '> 30m', warning_label: 'At Risk (20–30m)', within_label: '≤ 30m', ongoing_label: 'In QC2',
      over_count: ctOver, warning_count: ctWarn, within_count: ctWithin, ongoing_count: ctOngoing,
      no_action_count: ctNoAct, ongoing_breach: ctOpenBreach,
      total_count: ctOver + ctWarn + ctWithin + ctOngoing,
      skipped_count: ctSkipped,
      subtitle: 'Average QC2 duration · ' + ctDoneVals.length + ' tasks' + (ctSkipped ? (' · ' + ctSkipped + ' skip') : ''),
      breakdown_type: 'qs', breakdown: ctBreakdown
    },
    {
      id: 'quality_deviation', group: 'deviation', title: 'Company Deviation', target_label: '< 1.75%',
      target_pct: DEV_TARGET_PCT, dev_pct: cdPct, health_score: devRateToHealth_(cdPct),
      compliance_pct: cdPct, light: devRateLight_(cdPct),
      avg_fmt: cdOver + '/' + cdActiveTotal,
      over_label: 'Deviation', warning_label: 'Borderline', within_label: 'Clean', ongoing_label: '',
      over_count: cdOver, warning_count: cdWarn, within_count: cdWithin, ongoing_count: 0,
      hide_ongoing: true,
      no_action_count: cdNoAct + qdNoAct, ongoing_breach: 0,
      total_count: cdActiveTotal,
      sub_dev_count: qdOver, sub_total_count: qdActiveTotal, sub_dev_pct: qdPct,
      top_label: ldTop, top_client: cdTop, top_team: tdTop, top_qs: qdTop,
      subtitle: cdWarn > 0 ? ('Main Assignment · ' + cdWarn + ' borderline') : ('Main Assignment · ' + cdActiveTotal + ' tasks')
    }
  ];

  // Merge unique cases
  var mergedMap = {};
  var mergedList = [];
  for (var a = 0; a < cases.length; a++) {
    mergedMap[cases[a].case_id] = true;
    mergedList.push(cases[a]);
  }
  for (var b = 0; b < fixingRecords.length; b++) {
    if (!mergedMap[fixingRecords[b].case_id]) {
      mergedMap[fixingRecords[b].case_id] = true;
      mergedList.push(fixingRecords[b]);
    }
  }

  // Slim large Month/Custom payloads (>60 cases) so they fit Google RAM cache (Dossier lazy-loads on click)
  if (mergedList.length > 60) {
    for (var sl = 0; sl < mergedList.length; sl++) {
      delete mergedList[sl].all_comments;
      delete mergedList[sl].history;
    }
  }

  var meta = readMetaMap_();
  var lastSyncDt = parseIsoDate_(meta.last_sync_utc);
  var syncAgeSec = lastSyncDt ? Math.max(0, Math.floor((refNow.getTime() - lastSyncDt.getTime()) / 1000)) : null;

  return {
    ok: true,
    server_now_utc: refNow.toISOString(),
    oslo_now: fmtDateTz_(refNow, 'Europe/Oslo', 'yyyy-MM-dd HH:mm:ss'),
    vn_now: fmtDateTz_(refNow, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm:ss'),
    period: { mode: mode, start: period.start, end: period.end, label: period.label },
    sync: {
      status: meta.last_sync_status || 'Cloud Sheet Ready',
      last_sync_utc: meta.last_sync_utc || null,
      sync_age_sec: syncAgeSec,
      error: meta.last_error || null
    },
    quota: readTodayQuotaSummary_(meta),
    cards: cards,
    cases: mergedList,
    subtask_cases: subtaskCases,
    main_cases: mainCases,
    dev_roster: devRoster
  };
}

function fetchTaskDossier_(issueKey, dateVn) {
  var k = String(issueKey || '').trim();
  if (!k) return { ok: false, error: 'Missing key' };
  var candidates = [];
  if (dateVn && String(dateVn).length >= 7) {
    var archSh = findArchiveSheetForMonth_(String(dateVn).slice(0, 7));
    if (archSh) candidates.push(archSh);
  }
  var sheets = ensureSheets_();
  candidates.push(sheets.shRecent);
  candidates.push(sheets.shIssues);

  for (var i = 0; i < candidates.length; i++) {
    var sh = candidates[i];
    if (!sh) continue;
    var lastRow = sh.getLastRow();
    if (lastRow < 2) continue;
    var keys = sh.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var r = 0; r < keys.length; r++) {
      if (String(keys[r][0] || '').trim() === k) {
        var rowVals = sh.getRange(r + 2, 20, 1, 2).getValues()[0];
        var cmts = safeJson_(String(rowVals[0] || '[]'), []);
        for (var ci = 0; ci < cmts.length; ci++) {
          var cls = classifyCommentOrigin_(cmts[ci].author, cmts[ci].body, cmts[ci].jsd_public);
          cmts[ci].category = cls.cat;
          cmts[ci].category_label = cls.lbl;
        }
        var hist = safeJson_(String(rowVals[1] || '[]'), []);
        return { ok: true, key: k, all_comments: cmts, history: hist };
      }
    }
  }
  return { ok: false, error: 'Task not found in Sheet: ' + k };
}

function sumPositiveOutputs_(subObj) {
  var vals = [subObj.output_basic, subObj.output_hdr, subObj.output_credit];
  var sum = 0;
  for (var i = 0; i < vals.length; i++) {
    if (vals[i] !== null && vals[i] !== '' && !isNaN(vals[i]) && Number(vals[i]) > 0) {
      sum += Number(vals[i]);
    }
  }
  if (sum <= 0) return null;
  return Math.round(sum) === sum ? Math.round(sum) : Math.round(sum * 100) / 100;
}

function safeJson_(s, fallback) {
  try { return JSON.parse(s || ''); } catch (e) { return fallback; }
}
