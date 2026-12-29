// Diseños gratis. Para agregar uno: pon los archivos en web/assets/disenos/ y agrega aquí su ficha.
const e=(id,name,desc)=>({id:'emblema-'+id,name,desc,for:['laser','dtf'],art:`assets/disenos/emblema-${id}-negro.svg`,files:[['SVG para láser',`assets/disenos/emblema-${id}-negro.svg`],['PNG negro · 25 cm a 300 ppp',`assets/disenos/emblema-${id}-negro-25cm.png`],['PNG blanco · para prenda oscura',`assets/disenos/emblema-${id}-blanco-25cm.png`]]});
export const DISENOS=[
 e('montana','Emblema montaña','Un solo color, texto en curvas. Bueno para termos, parches y playeras.'),
 e('maguey','Emblema maguey','Un solo color, texto en curvas. Las hojas aguantan grabado desde 5 cm.'),
 e('taller','Emblema taller','Un solo color, texto en curvas. Engrane con chispa de láser.'),
 {id:'base-termo',name:'Base para grabar termos',desc:'Para Yeti 20, Yeti 30 y skinny, con o sin tornillos. Se ajusta a tu lámina antes de cortar.',for:['laser'],img:'assets/tools/base-termo.webp',files:[['Abrir y ajustar en Box','box/index.html?modelo=termobase']]}
];
