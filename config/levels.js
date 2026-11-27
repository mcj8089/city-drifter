// config/levels.js — City Drifter 关卡表（6 关一关一世界，机制阶梯而非数值堆量）。
// 字段口径与 curbside-rush 同源；本作新增：vehicle（本关任务载具）、hornYield（喇叭让道）、
// zoneKmh（测速区阈值）、beacons（信标数）。goal 语义按本关 mechanic 解释。
//
// 硬规则自查：
// 1. 对象单层；2. 第 1 关 tutorial+failSafe 无 timeLimit；3. twistAxis 无连续 3 关同轴
//    （space→time→speed→space→enemy→rule）；4. 难度相邻增幅 ≤2.0（1.5→3.2→4.8→6.2→7.4→8.8）；
// 5. 末关 reuse ≥2（beacons/zone/park/horn 四机制组合）。
export const LEVELS = [
  { id: 1, chapter: 1, pacing: "teach", tutorial: true, failSafe: true, teachSteps: 3,
    titleKey: "lv.1.title", hintKey: "hint.l1",
    verb: "reach", newMechanic: "beacons", twistAxis: "space",
    twist: "清晨空城没有车流没有计时，只要点亮 8 座信标塔：跟着箭头把整座城摸一遍",
    fun: "第一次在开放城里自由驰骋，顺便把漂摸熟",
    focus: "油门/刹车/转向 + 信标判定 + V 键切车",
    difficulty: 1.5, reuse: [], routeSeed: 11,
    vehicle: "sports", switchable: true,
    goal: 8, obstacles: 0, traffic: 0, speed: 12, lives: 9,
    grip: 1.0, trafficLights: false, night: false, spawnPattern: "empty",
    egg: { type: "drift", note: "在中央喷泉广场连续漂移 3 秒，信标全变金色" } },

  { id: 2, chapter: 1, pacing: "practice", tutorial: false, failSafe: false, teachSteps: 0,
    titleKey: "lv.2.title", hintKey: "hint.l2",
    verb: "haul", newMechanic: "patience", twistAxis: "time",
    twist: "换上出租车：乘客的耐心条上车就开始掉，慢一秒就跳表跳掉一截车费",
    fun: "一边看后视镜一边算这一单还来不来得及",
    focus: "送达窗口内的速度管理",
    difficulty: 3.2, reuse: ["reach"], routeSeed: 23,
    vehicle: "taxi", switchable: false,
    goal: 4, timeLimit: 75, obstacles: 6, traffic: 4, speed: 13, lives: 5,
    grip: 1.0, trafficLights: false, night: false, spawnPattern: "commute",
    egg: { type: "nodamage", note: "全程无碰撞送满 4 单，第 4 单车费翻三倍" } },

  { id: 3, chapter: 1, pacing: "twist", tutorial: false, failSafe: false, teachSteps: 0,
    titleKey: "lv.3.title", hintKey: "hint.l3",
    verb: "speedrun", newMechanic: "speedzone", twistAxis: "speed",
    twist: "交警装了测速门：必须以 90km/h 以上穿门才算有效，慢了白跑一趟",
    fun: "明知要冲，还得在车流里攒出冲刺距离",
    focus: "冲刺距离的规划（助跑路线读法）",
    difficulty: 4.8, reuse: ["reach", "haul"], routeSeed: 31,
    vehicle: "sports", switchable: false,
    goal: 6, timeLimit: 70, obstacles: 10, traffic: 6, speed: 15, lives: 5,
    zoneKmh: 90, grip: 1.0, trafficLights: true, night: false, spawnPattern: "cross",
    egg: { type: "over", note: "以 130km/h 以上穿过最后一道门，全城限速牌翻绿" } },

  { id: 4, chapter: 1, pacing: "test", tutorial: false, failSafe: false, teachSteps: 0,
    titleKey: "lv.4.title", hintKey: "hint.l4",
    verb: "park", newMechanic: "busstop", twistAxis: "space",
    twist: "换开巴士：要把整台车停进站框才算数，冲框或停偏都得倒回去重来",
    fun: "开惯跑车再开 12 米长的巴士，车的后半截像不存在",
    focus: "大车身的空间预判（后轮内轮差）",
    difficulty: 6.2, reuse: ["reach", "haul"], routeSeed: 47,
    vehicle: "bus", switchable: false,
    goal: 5, timeLimit: 85, obstacles: 14, traffic: 5, speed: 14, lives: 5,
    parkSpeed: 3, grip: 0.94, trafficLights: true, night: false, spawnPattern: "tight",
    egg: { type: "perfect", note: "连续 3 站一次停准（不倒车修正），乘客报以欢呼并多给一倍车费" } },

  { id: 5, chapter: 2, pacing: "breath", tutorial: false, failSafe: false, teachSteps: 0,
    titleKey: "lv.5.title", hintKey: "hint.l5",
    verb: "horn", newMechanic: "horn_yield", twistAxis: "enemy",
    twist: "午夜城区车流翻倍、视野只剩车灯照出的路：按喇叭能逼前车让道，让出来的缝就是你的路",
    fun: "在只剩车灯的黑暗里按喇叭开出一条线",
    focus: "喇叭时机 + 夜视路线记忆",
    difficulty: 7.4, reuse: ["reach", "haul", "speedzone"], routeSeed: 53,
    vehicle: "taxi", switchable: false,
    goal: 4, timeLimit: 80, obstacles: 12, traffic: 10, speed: 16, lives: 6,
    hornYield: true, zoneKmh: 80, grip: 0.92, trafficLights: false, night: true, spawnPattern: "night",
    egg: { type: "horn", note: "在同一辆车前按 3 次喇叭，司机摇下窗竖中指（彩蛋音效+金币）" } },

  { id: 6, chapter: 2, pacing: "test", tutorial: false, failSafe: false, teachSteps: 0,
    titleKey: "lv.6.title", hintKey: "hint.l6",
    verb: "race", newMechanic: null, twistAxis: "rule",
    twist: "全城计时赛：信标串联测速门与站框，一路上漂移、冲刺、精准全要，连击不断才拿得满星",
    fun: "把前五关学的每根肌肉连成一条不断线的冲刺",
    focus: "三机制组合下的路线取舍",
    difficulty: 8.8, reuse: ["reach", "haul", "speedzone", "park"], routeSeed: 67,
    vehicle: "sports", switchable: false,
    goal: 8, timeLimit: 150, obstacles: 18, traffic: 12, speed: 22, lives: 5,
    hornYield: true, zoneKmh: 95, parkSpeed: 4, grip: 0.92, trafficLights: true, night: true, spawnPattern: "rush",
    egg: { type: "goldenlap", note: "比标准线快 20 秒完赛，终点升起金色烟花并解锁金色涂装" } }
];
