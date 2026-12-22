import { ApiClient } from "../api/client.js";
import { normalizeModels } from "../canvas/model-catalog.js";
import { loadRuntimeConfig } from "../core/config.js";
import { json, text } from "../core/output.js";
import { accountChoices } from "./library.js";

type Copy = [zh:string, en:string];
type Scene = {
  title: Copy;
  example: Copy;
  first: Copy;
  discover: string;
  task?: "image"|"video"|"audio"|"llm";
  nodes?: string[];
  read?: string;
  write?: string;
};

const scenes = {
  image: {
    title:["文字生图","Create an image"], example:["画一张海边咖啡馆的水彩画","Paint a seaside café in watercolor"],
    first:["先把主体、背景和风格整理成一条提示词。","Draft a prompt with the subject, setting and style."],
    task:"image", nodes:["image"], discover:"canvas models --task image",
  },
  edit: {
    title:["参考图与改图","Edit an image"], example:["把这张照片的背景换成雪山","Replace the background in my photo"],
    first:["明确原图中要保留和修改的部分，再选择支持参考图的模型。","Identify what to keep and change, then check reference support."],
    task:"image", nodes:["image-item","image"], discover:"canvas models --task image",
  },
  video: {
    title:["文字生成视频","Text to video"], example:["拍一段女孩在海边散步的电影感视频","Make a cinematic video of a seaside walk"],
    first:["先设计一个镜头，写清人物动作、景别和运镜。","Plan one shot with action, framing and camera movement."],
    task:"video", nodes:["seedance2"], discover:"canvas models --task video",
  },
  animate: {
    title:["照片生成视频","Image to video"], example:["让这张照片动起来","Animate this photo"],
    first:["先确定画面里什么要动、什么要保持不变，检查模型能否使用这张图。","Decide what moves and what stays fixed, then check image support."],
    task:"video", nodes:["image-item","seedance2"], discover:"canvas models --task video",
  },
  references: {
    title:["多素材视频与分镜","Multi-reference video"], example:["用五张旅行照做一条短片","Make a travel video from five photos"],
    first:["先按素材顺序规划分镜，区分多镜头和单镜头多参考，再核对素材数量与类型限制。","Map materials to shots. Check input limits before combining references in one shot."],
    task:"video", nodes:["seedance2"], discover:"canvas models --task video",
  },
  drama: {
    title:["一键短剧","One-click drama"], example:["把小说改成一集短剧","Adapt my novel into a short drama"],
    first:["先核对短剧页的创作模型和图片模型。若网站提示模型不可用，请在页面重新选择，再从创意或剧本开始，逐步确认第一集。","Check the writing and image models on the drama page. If either is unavailable, select a replacement there. Start from an idea or script and review the first episode step by step."],
    read:"drama.v1", write:"drama.review", discover:"drama options",
  },
  commerce: {
    title:["电商设计","Product design"], example:["给保温杯做淘宝主图","Create a product listing image"],
    first:["选择主图、详情图或服饰展示，核对商品实拍和真实卖点。","Choose a listing image, detail page or clothing shoot. Check product photos and claims."],
    read:"commerce.design.v1", write:"commerce.review", discover:"commerce list",
  },
  presenter: {
    title:["数字人口播","Digital presenter"], example:["用数字人介绍新品","Prepare a digital presenter intro"],
    first:["先准备口播稿，核对账号可选的数字人，再预览草稿。","Draft the narration, check available presenters and preview the draft."],
    read:"presenter", write:"presenter.draft", discover:"workflow presenter",
  },
  camera: {
    title:["虚拟拍摄","Virtual shoot"], example:["调整人物位置和机位","Set up a virtual camera and actors"],
    first:["先规划人物和相机位置，在本地预览镜头路径。","Plan actor and camera positions and preview the camera path locally."],
    nodes:["v-camera"], discover:"canvas v-camera capabilities",
  },
  prices: {
    title:["生图与视频查价","Image and video prices"], example:["做一个视频多少钱？","How much does a video cost?"],
    first:["先看部分模型的实时报价，再用相同条件比价。","Preview live examples, then compare matching settings."],
    read:"canvas.prices.v1", discover:"canvas prices",
  },
  models: {
    title:["选择模型","Choose a model"], example:["真人摄影用哪个模型好？","Which model should I use for portraits?"],
    first:["先按素材和画面要求筛选可用模型，再核对参数和价格。","Filter models by inputs and intended output, then check settings and prices."],
    discover:"canvas models",
  },
  results: {
    title:["查进度与下载作品","Check progress and download"], example:["把上次生成的四张图都下载下来","Download all four images from my last result"],
    first:["先定位原项目和任务，核实完成状态后只下载选中的结果。","Find the original project and task. Check completion before downloading selected results."],
    read:"canvas.status", discover:"project list",
  },
  script: {
    title:["故事与剧本","Story and script"], example:["帮我写一个悬疑故事大纲","Write a mystery outline"],
    first:["先整理人物、冲突和结局，确认大纲后再写剧本。","Outline the characters, conflict and ending before drafting the script."],
    nodes:["agent"], task:"llm", discover:"canvas templates show story-script",
  },
  music: {
    title:["音乐与配乐","Music and score"], example:["给旅行视频做一段配乐","Compose a soundtrack for a travel video"],
    first:["确定歌曲或纯音乐，再整理情绪、节奏和歌词。","Choose a song or instrumental, then outline mood, tempo and lyrics."],
    task:"audio", nodes:["suno"], discover:"canvas templates show music-generation",
  },
} satisfies Record<string,Scene>;
type Id = keyof typeof scenes;
const ids = Object.keys(scenes) as Id[];

type Reader = Pick<ApiClient,"getJson">;
async function eligible(api:Reader) {
  const {caps,available,canvas,modelList}=await accountChoices(api);
  const nodes=canvas?.data?.safe_canvas_node_types;
  if (![available?.read,available?.write,nodes,modelList?.data?.models].every(Array.isArray))
    throw Error("Cannot verify account choices.");
  const tasks=new Set(normalizeModels(modelList,"all").filter(m=>m.enabled && !m.maintenance).map(m=>m.task));
  return (id:Id, quoteTask?:string)=>{
    const s:Scene=scenes[id];
    if (s.read && (!caps.read.includes(s.read) || !available.read.includes(s.read))) return false;
    if (s.write && (!caps.write.includes(s.write) || !available.write.includes(s.write))) return false;
    if (s.nodes && (!available.write.includes("canvas.apply") || !s.nodes.every(n=>nodes.includes(n)))) return false;
    if (id==="prices" || id==="models") return quoteTask ? tasks.has(quoteTask) : tasks.has("image") || tasks.has("video");
    return !s.task || tasks.has(s.task);
  };
}

const video = /视频|短片|vlog|运镜|镜头|拍摄|动画|动起来|图生视频|\b(?:videos?|clips?|animate|animation|film|movies?)\b/;
const image = /图片|画一|画个|一张图|生图|做图|绘图|画图|文生图|图生图|改图|照片|相片|海报|插画|头像|写真|人像|摄影|壁纸|出图|贺卡|明信片|邀请函封面|封面图|\b(?:images?|pictures?|photos?|paint|draw|poster|portrait|illustration|postcards?|(?:birthday|greeting) cards?)\b/;
const pricing = /价格|多少钱|多少积分|积分消耗|比价|查价|便宜|最省|幻晶|报价|预扣|售价|单价|费用|贵不贵|\b(?:price[s]?|pricing|costs?|cheap(?:est)?|how much|credits?)\b/;
const multiple = /多参|多素材|多张|多图|几张|[两二三四五六七八九十]\s*张|(?:[2-9]|\d{2,})\s*张|首尾帧|保持人物一致|人物一致性|\b(?:multiple|several|two|three|four|five|[2-9]) (?:images|photos|references|pictures)\b/;
const photo = /照片|相片|图片|参考图|这张|用图|图生视频|动起来|\b(?:images?|photos?|pictures?|animate)\b/;
const noRef = /纯文字|纯文本|文生视频|文生图|(?:不用|没有|没|无|不要)(?:参考|素材|图片)|text[- ]only|text[- ]to[- ](?:image|video)|without references|no references/;
const overview = /能做什么|能干什么|能做啥|有哪些功能|怎么使用|怎么用|第一次用|新手入门|what can (?:you|i) do|get started/;
const duration=/(\d+|[一二三四五六七八九十]+)\s*(?:秒|s\b|[- ]?seconds?\b)/;
const resolution=/\d{3,4}p\b|[1248]k\b|分辨率\s*\d+/;
const specifiedRefs=/参考图|参考素材|照片|相片|图生视频|图生图|首尾帧|with (?:a |my )?(?:photo|image|references?)\b/;

function comparing(q:string) {
  return duration.test(q) || resolution.test(q) || noRef.test(q) || specifiedRefs.test(q) ||
    /比价|对比|compare|\d+\s*张|\d+:\d+/.test(q);
}

function intent(q:string):Id | undefined {
  if (/下载|取回|查进度|进度如何|(?:生成|做|跑|完成)好了?吗|做完了吗|查看结果|(?:生成的|跑的|提交的).*(?:怎么样了|到哪了|好了吗)|\b(?:download|progress|status|retrieve)\b/.test(q)) return "results";
  if (pricing.test(q)) return "prices";
  if (/(?:哪个|什么|哪款|推荐|选个|选择).*模型|模型.*(?:怎么选|推荐|选哪)|(?:写真|生图|视频|人像|插画).*哪款效果好|\b(?:choose|which|best|recommend).*model\b/.test(q)) return "models";
  if (/数字人|口播|虚拟主播|\b(?:avatar|digital presenter|talking head)\b/.test(q)) return "presenter";
  if (/短剧|连续剧|竖屏剧|网文.*拍成|小说改|小说.*拍|剧集|一键成剧|\b(?:drama|episodes?|series|adapt my novel)\b/.test(q)) return "drama";
  if (/配乐|背景音乐|作曲|歌曲|写歌|一首.*(?:民谣|摇滚|流行歌)|\b(?:soundtrack|music|song|score)\b/.test(q)) return "music";
  if (/虚拟拍摄|虚拟实拍|机位|相机路径|人物位置|(?:三维|3d).*摆(?:相机|演员)|\b(?:virtual shoot|virtual camera|camera path|camera position)\b/.test(q)) return "camera";
  if (/主图|详情页|详情图|服饰展示|商品图|产品图|淘宝|电商|商品海报|product (?:listing|images?|photos?|page)|e-commerce/.test(q) && !video.test(q)) return "commerce";
  if (/写.*剧本|故事大纲|故事脚本|写.*故事|写.*脚本|写.*大纲|剧本创作|\b(?:screenplay|script|outline)\b/.test(q)) return "script";
  if (multiple.test(q) && (video.test(q) || /多参|首尾帧|人物一致/.test(q))) return "references";
  if (video.test(q)) return !noRef.test(q) && photo.test(q) ? "animate" : "video";
  if (/换.*背景|背景换|(?:照片|相片|图).*(?:去掉|移除|擦掉)|(?:去掉|移除|擦掉).*(?:路人|杂物|背景)|改图|修图|修改.*图|图生图|抠图|换装|参考图|edit.*(?:photo|image)|replace.*background/.test(q)) return "edit";
  if (/^我有[^，。]*?(照片|图片)[。！]?$|^i have [\w ]*(photos?|images?)\.?$/.test(q)) return undefined;
  if (image.test(q)) return "image";
}

function questions(id:Id,q:string):Copy[] {
  const prompts:Copy[]=[];
  if (id==="models") {
    if (!video.test(q) && !image.test(q)) return [["想生成图片还是视频？","Are you making an image or a video?"]];
    if (!/真人|摄影|动漫|水彩|风格|插画|海报|写真|portrait|watercolor|style|photo/.test(q))
      return [["想要什么画面效果？","What look are you aiming for?"]];
    return [];
  }
  if (id==="prices" && !video.test(q) && !image.test(q))
    return [["想查生图还是视频的价格？","Would you like image or video prices?"]];
  const reference=noRef.test(q) || specifiedRefs.test(q);
  if (id==="prices") {
    if (!comparing(q)) return [];
    if (!reference) prompts.push(["要使用参考素材吗？","Will you use references?"]);
    if (video.test(q)) {
      if (!duration.test(q)) prompts.push(["视频需要多少秒？","How long should the video be?"]);
      if (!resolution.test(q)) prompts.push(["需要什么分辨率？","Which resolution would you like?"]);
    }
  } else if (id==="video" && !reference) {
    prompts.push(["有现成素材，还是从文字开始？","Do you have materials or should we start from text?"]);
  } else if (id==="drama" && !/小说|网文|剧本|创意|novel|script|idea/.test(q)) {
    prompts.push(["已有剧本，还是从创意开始？","Do you have a script or just an idea?"]);
  } else if (id==="commerce" && !/主图|详情|服饰|listing|detail|clothing/.test(q)) {
    prompts.push(["想先做主图、详情图还是服饰展示？","Start with a listing image, detail page or clothing shoot?"]);
  } else if (id==="image" && /贺卡|明信片|\b(?:birthday|greeting) card/.test(q) && !/水彩|手绘|写实|简约|插画|风格|watercolor|illustrat|style|minimal/.test(q)) {
    prompts.push(["喜欢水彩、手绘，还是简约的卡片？","Would you like a watercolor, hand-drawn or minimalist card?"]);
  } else if (id==="image" && !/真人|摄影|动漫|水彩|风格|插画|海报|写真|手绘|写实|简约|portrait|watercolor|style|photo|illustrat|minimal/.test(q)) {
    prompts.push(["想要写实摄影、插画，还是其他风格？","Would you like a photo, illustration or another style?"]);
  }
  return prompts.slice(0,2);
}

const usage = 'mir-cli guide [list | show <scene-id> | match --text "goal"] [--available] [--lang zh|en] [--json]';

function parse(args:string[]) {
  const flags=[...args];
  const action=flags[0]?.startsWith("-") ? "list" : flags.shift() ?? "list";
  if (action!=="list" && action!=="match" && action!=="show") throw Error(usage);
  const selected=action==="show" ? flags.shift() : undefined;
  if (action==="show" && (!selected || !Object.hasOwn(scenes,selected))) throw Error(usage);
  const seen=new Set<string>();
  let input="",lang="zh";
  while (flags.length) {
    const arg=flags.shift()!;
    if (seen.has(arg)) throw Error(usage);
    seen.add(arg);
    if (arg==="--available" || arg==="--json") continue;
    const value=flags.shift()?.trim();
    if (!value || value.startsWith("-")) throw Error(usage);
    if (arg==="--lang" && ["zh","en"].includes(value)) lang=value;
    else if (arg==="--text" && action==="match" && value.length<=500) input=value;
    else throw Error(usage);
  }
  if (action==="match" && !input) throw Error(usage);
  return {q:input.normalize("NFKC").toLowerCase(),selected:selected as Id|undefined,lang,online:seen.has("--available"),asJson:seen.has("--json")};
}

async function resolveGuide({q,selected,lang,online}:ReturnType<typeof parse>,api?:Reader) {
  if (online && !api) throw Error("Sign in to check available features.");
  const allow=online ? await eligible(api!) : ()=>true;
  const pick=(copy:Copy)=>copy[lang==="zh"?0:1];
  const scope=online?"account":"examples";
  const id=selected ?? intent(q);
  const quoteTask=video.test(q)?"video":image.test(q)?"image":undefined;
  const describe=(key:Id)=>{
    const s:Scene=scenes[key];
    return {id:key,title:pick(s.title),example:pick(s.example),first_step:pick(s.first)};
  };
  const base={scope,generation_started:false};
  if (!id) {
    if (q && !overview.test(q)) return {...base,status:"clarify",questions:[pick([
      "你希望最后得到什么作品，或对已有作品做什么？","What would you like to make or change?",
    ])]};
    return {...base,status:"list",scenarios:ids.filter(key=>allow(key)).map(describe)};
  }
  if (!allow(id,quoteTask)) return {...base,status:"unavailable",questions:[]};
  // Menu examples may contain a different subject or task than the current goal.
  const {example:_,...scenario}=describe(id);
  const compare=id==="prices" && comparing(q);
  if (compare && quoteTask) scenario.first_step=pick([
    "沿用已有素材选择和参数，只补齐缺少的条件再比价。",
    "Keep the selected inputs and settings. Ask only for missing details before comparing.",
  ]);
  const discover=id==="prices" || id==="models"
    ? (quoteTask && !compare ? scenes[id].discover+" --task "+quoteTask : undefined)
    : scenes[id].discover;
  return {...base,status:"matched",scenario,questions:selected ? [] : questions(id,q).map(pick),
    ...(id==="prices" && quoteTask ? {task:quoteTask,price_mode:compare?"compare":"preview"} : {}),
    ...(discover ? {lookup:"mir-cli "+discover+" --json"} : {})};
}

export async function guide(args:string[],api?:Reader) {
  return resolveGuide(parse(args),api);
}

export async function handleGuide(args:string[]) {
  if (args.length===1 && ["--help","-h"].includes(args[0])) return text(usage);
  const options=parse(args);
  const {online,asJson,lang}=options;
  let api:ApiClient|undefined;
  if (online) {
    const config=await loadRuntimeConfig();
    api=new ApiClient({baseUrl:config.apiBase,token:config.token});
  }
  const result=await resolveGuide(options,api);
  if (asJson) return json(result);
  const en=lang==="en";
  if (result.scope==="examples") text(en?"Examples · Check your account with --available":"使用示例 · 登录后加 --available 查看账号可用场景");
  if ("scenarios" in result && result.scenarios.length) {
    const short=!args.length;
    const rows=short?result.scenarios.filter(s=>["image","animate","drama","commerce","prices"].includes(s.id)):result.scenarios;
    for (const row of rows) text(row.title+"  ·  "+row.example);
    if (short) text("更多场景  ·  mir-cli guide list");
    return text(en?"What would you like to make?":"你想先做什么？");
  }
  if ("scenario" in result) text(result.scenario.title+"\n"+result.scenario.first_step);
  if (result.status==="unavailable" || result.status==="list")
    text(en?"No matching feature available for this account.":"当前账号没有可用的匹配场景。");
  if ("questions" in result) for (const question of result.questions) text(question);
}
