'use strict';

(() => {
  const languages = ['es', 'pt', 'ja', 'ko'];
  const supported = new Set(['en', ...languages]);
  const preferred = [...(navigator.languages || []), navigator.language].filter(Boolean);
  const locale = preferred.find(value => supported.has(value.toLowerCase().split('-')[0])) || 'en';
  const language = locale.toLowerCase().split('-')[0];
  const column = languages.indexOf(language);

  // English source text | Spanish | Portuguese | Japanese | Korean
  const rows = `
Bombers|Bomberos|Bombardeiros|ボンバー|봄버
Unique browsers that have played|Navegadores únicos que han jugado|Navegadores únicos que jogaram|プレイしたブラウザーの数|플레이한 브라우저 수
Connecting…|Conectando…|Conectando…|接続中…|연결 중…
Reconnecting…|Reconectando…|Reconectando…|再接続中…|다시 연결 중…
Retrying connection…|Reintentando conexión…|Tentando conectar novamente…|接続を再試行中…|연결 재시도 중…
Arena full|Arena llena|Arena lotada|満員です|경기장이 가득 찼어요
All six player slots are taken.|Los seis lugares están ocupados.|As seis vagas estão ocupadas.|6人分の枠が埋まっています。|여섯 자리가 모두 찼어요.
Could not load arena. Refresh to try again.|No se pudo cargar la arena. Recarga la página.|Não foi possível carregar a arena. Atualize a página.|アリーナを読み込めませんでした。ページを再読み込みしてください。|경기장을 불러오지 못했어요. 페이지를 새로고침해 주세요.
Start a new game|Iniciar una partida|Iniciar uma partida|新しい対戦を始める|새 게임 시작
Sound effects|Efectos de sonido|Efeitos sonoros|効果音|효과음
Music|Música|Música|音楽|음악
How to play|Cómo jugar|Como jogar|遊び方|게임 방법
Game guide|Guía del juego|Guia do jogo|ゲームガイド|게임 가이드
About|Acerca de|Sobre|ゲームについて|게임 소개
Toolbar|Barra de botones|Barra de botões|ツールバー|도구 모음
Toggle sound effects.|Activa o silencia los efectos.|Ligue ou desligue os efeitos sonoros.|効果音を切り替えます。|효과음을 켜거나 꺼요.
Toggle stage music.|Activa o silencia la música.|Ligue ou desligue a música da fase.|ステージの音楽を切り替えます。|스테이지 음악을 켜거나 꺼요.
Open this guide.|Abre esta guía.|Abra este guia.|このガイドを開きます。|이 가이드를 열어요.
Move the D-pad and buttons.|Mueve la cruceta y los botones.|Mova o direcional e os botões.|十字キーとボタンの位置を変えます。|방향 패드와 버튼을 옮겨요.
Start a fresh solo round.|Empieza una ronda de práctica.|Comece um novo treino solo.|ソロ練習を最初からやり直します。|새 솔로 연습을 시작해요.
Open the session recap.|Abre el resumen de la sesión.|Abra o resumo da sessão.|セッション結果を開きます。|세션 요약을 열어요.
Expand the game on supported devices.|Amplía el juego en dispositivos compatibles.|Amplie o jogo em dispositivos compatíveis.|対応端末で全画面表示にします。|지원되는 기기에서 전체 화면을 사용해요.
Share the current game link.|Comparte el enlace de la partida.|Compartilhe o link da partida atual.|プレイ中の対戦リンクを共有します。|현재 게임 링크를 공유해요.
Matches|Partidas|Partidas|対戦形式|경기 방식
Two, three, or five players play free-for-all. Four or six play in pairs, with friendly fire on.|Con dos, tres o cinco se juega todos contra todos. Con cuatro o seis, se juega en parejas con fuego amigo.|Com dois, três ou cinco, é cada um por si. Com quatro ou seis, jogue em duplas com fogo amigo.|2・3・5人では個人戦。4・6人では2人組のチーム戦で、味方の爆風でもダメージを受けます。|2명, 3명, 5명은 개인전이에요. 4명, 6명은 2인 팀으로 플레이하며 아군도 공격에 맞을 수 있어요.
Round limits|Límites de la ronda|Limites da rodada|対戦の上限|라운드 한도
If anyone is still learning, everyone gets up to 4 bombs, 4 speed and 6 flame. Check the countdown for the round limits.|Si alguien sigue aprendiendo, todos tienen como máximo 4 bombas, 4 de velocidad y 6 de alcance. La cuenta regresiva muestra los límites.|Se alguém ainda estiver aprendendo, o limite para todos é de 4 bombas, 4 de velocidade e 6 de alcance. Veja os limites na contagem regressiva.|練習中のプレイヤーが1人でもいれば、全員の上限は爆弾4・速度4・火力6になります。上限はカウントダウンに表示されます。|아직 배우는 플레이어가 있으면 모두 폭탄 4개, 속도 4, 화력 6까지 올릴 수 있어요. 카운트다운에서 한도를 확인하세요.
Survival average|Media de supervivencia|Média de sobrevivência|平均生存率|평균 생존율
The HUD shows the share of opposing bombers you outlasted in your last 10 multiplayer rounds. Simultaneous knockouts count half. Reach 50% to unlock full caps.|El panel muestra a qué porcentaje de rivales sobreviviste en tus últimas 10 rondas multijugador. Las eliminaciones simultáneas cuentan como la mitad. Llega al 50% para desbloquear los límites completos.|O HUD mostra a porcentagem de adversários que você superou em tempo de sobrevivência nas últimas 10 rodadas multijogador. Nocautes simultâneos valem metade. Chegue a 50% para liberar os limites completos.|直近10回の対戦で、自分より先に脱落した相手の割合を表示します。同時に脱落した場合は半分として数えます。50％に達すると通常の上限が解放されます。|최근 멀티플레이 10라운드에서 나보다 먼저 탈락한 상대의 비율을 표시해요. 동시에 탈락하면 절반으로 계산해요. 50%에 도달하면 기본 한도가 해금돼요.
Session replays|Repeticiones de la sesión|Replays da sessão|セッションのリプレイ|세션 리플레이
Leave game to see standings and highlights. Pick a moment to share or download as a GIF.|Sal de la partida para ver la clasificación y los momentos destacados. Elige uno para compartirlo o descargarlo como GIF.|Saia da partida para ver a classificação e os destaques. Escolha um momento para compartilhar ou baixar como GIF.|対戦から退出すると順位とハイライトを見られます。好きな場面を共有したりGIFで保存したりできます。|게임을 나가면 순위표와 하이라이트를 볼 수 있어요. 장면을 골라 공유하거나 GIF로 저장하세요.
Install the app|Instalar la app|Instalar o app|アプリのインストール|앱 설치
Choose Add to Home Screen from Chrome’s menu on Android or Safari’s Share menu on iPhone and iPad.|Elige Añadir a la pantalla de inicio en el menú de Chrome en Android o en Compartir de Safari en iPhone y iPad.|Escolha Adicionar à tela inicial no menu do Chrome no Android ou no menu Compartilhar do Safari no iPhone e iPad.|AndroidではChromeのメニューから、iPhone・iPadではSafariの共有メニューから「ホーム画面に追加」を選びます。|Android에서는 Chrome 메뉴, iPhone과 iPad에서는 Safari 공유 메뉴에서 홈 화면에 추가를 선택하세요.
Edit touch controls|Editar controles táctiles|Editar controles por toque|タッチ操作を編集|터치 조작 편집
Reset practice|Reiniciar práctica|Reiniciar treino|練習をやり直す|연습 다시 시작
Leave game|Salir de la partida|Sair da partida|対戦から退出|게임 나가기
Enter fullscreen|Pantalla completa|Tela cheia|全画面表示|전체 화면
Exit fullscreen|Salir de pantalla completa|Sair da tela cheia|全画面表示を終了|전체 화면 종료
Fullscreen is unavailable in this browser.|Este navegador no admite pantalla completa.|Este navegador não oferece tela cheia.|このブラウザーでは全画面表示にできません。|이 브라우저는 전체 화면을 지원하지 않아요.
Player name|Nombre del jugador|Nome do jogador|プレイヤー名|플레이어 이름
Your name|Tu nombre|Seu nome|名前|이름
Kids Mode|Modo infantil|Modo infantil|キッズモード|어린이 모드
Kids Mode enabled.|Modo infantil activado.|Modo infantil ativado.|キッズモードが有効になりました。|어린이 모드가 켜졌어요.
Invite friend|Invitar|Convidar|友達を招待|친구 초대
Close invite|Cerrar invitación|Fechar convite|招待を閉じる|초대 닫기
Share this link|Comparte este enlace|Compartilhe este link|このリンクを共有|이 링크 공유
Link copied!|¡Enlace copiado!|Link copiado!|リンクをコピーしました！|링크를 복사했어요!
Invite link copied.|Enlace de invitación copiado.|Link de convite copiado.|招待リンクをコピーしました。|초대 링크를 복사했어요.
North player panels|Paneles de jugadores arriba|Painéis de jogadores no topo|上側のプレイヤー情報|위쪽 플레이어 정보
Side player panels|Paneles de jugadores a los lados|Painéis de jogadores nas laterais|左右のプレイヤー情報|양옆 플레이어 정보
South player panels|Paneles de jugadores abajo|Painéis de jogadores embaixo|下側のプレイヤー情報|아래쪽 플레이어 정보
Time until falling blocks|Tiempo hasta la caída de bloques|Tempo até os blocos caírem|ブロックが落ちるまで|블록 낙하까지 남은 시간
Bomberman arena|Arena de Bomberman|Arena de Bomberman|ボンバーマンのアリーナ|봄버맨 경기장
YOU|TÚ|VOCÊ|自分|나
ALLY|ALIADO|ALIADO|味方|아군
Round starts in|La ronda empieza en|A rodada começa em|対戦開始まで|라운드 시작까지
PLAY AGAIN|VOLVER A JUGAR|JOGAR DE NOVO|もう一度遊ぶ|다시 하기
PLAY IN THIS TAB|JUGAR AQUÍ|JOGAR AQUI|このタブで遊ぶ|이 탭에서 하기
Touch controls|Controles táctiles|Controles por toque|タッチ操作|터치 조작
Movement joystick|Control de movimiento|Controle de movimento|移動スティック|이동 조이스틱
Move up|Mover arriba|Mover para cima|上へ移動|위로 이동
Move left|Mover a la izquierda|Mover para a esquerda|左へ移動|왼쪽으로 이동
Move right|Mover a la derecha|Mover para a direita|右へ移動|오른쪽으로 이동
Move down|Mover abajo|Mover para baixo|下へ移動|아래로 이동
Plant bomb|Colocar bomba|Colocar bomba|ボムを置く|폭탄 놓기
Throw bomb|Lanzar bomba|Arremessar bomba|ボムを投げる|폭탄 던지기
RESET|RESTABLECER|REDEFINIR|リセット|초기화
DONE|LISTO|PRONTO|完了|완료
Close guide|Cerrar guía|Fechar guia|ガイドを閉じる|가이드 닫기
Space|Espacio|Espaço|スペース|스페이스
Move with {wasd}, arrows, or the D-pad. Plant with {space} or {a}.|Muévete con {wasd}, las flechas o la cruceta. Coloca bombas con {space} o {a}.|Mova-se com {wasd}, as setas ou o direcional. Coloque bombas com {space} ou {a}.|{wasd}・矢印キー・十字キーで移動。{space} または {a} でボムを置きます。|{wasd}, 방향키 또는 방향 패드로 이동하세요. {space} 또는 {a}로 폭탄을 놓으세요.
Last bomber or team standing wins. {hurry} starts at {time}.|Gana el último jugador o equipo en pie. {hurry} empieza a los {time}.|Vence o último jogador ou equipe de pé. {hurry} começa aos {time}.|最後まで残ったプレイヤーかチームの勝ち。{time}で{hurry}が始まります。|마지막까지 살아남은 플레이어나 팀이 승리해요. {time}에 {hurry}가 시작돼요.
Hurry Up|Prisa|Hora da pressa|ハリーアップ|서두르기
Bomb Up|Más bombas|Mais bombas|ボムアップ|폭탄 업
Carry more bombs.|Lleva más bombas.|Carregue mais bombas.|ボムを置ける数が増えます。|놓을 수 있는 폭탄이 늘어나요.
Fire Up|Más alcance|Mais alcance|ファイアーアップ|화력 업
Longer blasts.|Aumenta el alcance de las explosiones.|As explosões vão mais longe.|爆風の範囲が広がります。|폭발 범위가 늘어나요.
Skates|Patines|Patins|スケート|스케이트
Move faster.|Muévete más rápido.|Mova-se mais rápido.|移動が速くなります。|더 빨리 움직여요.
Top Up|Al máximo|Carga total|フルパワー|풀 파워
Fill bombs, flame and speed to the round limits. Unlock all three abilities.|Sube las bombas, el alcance y la velocidad al límite de la ronda. Desbloquea las tres habilidades.|Aumenta bombas, alcance e velocidade até os limites da rodada. Libera as três habilidades.|爆弾数・火力・速度をこの対戦の上限まで上げ、3つの能力を解放します。|폭탄 수, 화력, 속도를 라운드 한도까지 올리고 세 가지 능력을 모두 해금해요.
At Hurry Up, up to one Top Up per surviving bomber lands.|En Prisa cae hasta una mejora Al máximo por cada jugador con vida.|Na Hora da pressa cai até uma Carga total por sobrevivente.|ハリーアップで生き残った人数分までフルパワーが落ちてきます。|서두르기가 시작되면 생존자 수만큼 풀 파워가 떨어질 수 있어요.
Kick|Patada|Chute|キック|킥
Walk into a bomb with room to roll.|Camina hacia una bomba que tenga espacio para rodar.|Ande contra uma bomba que tenha espaço para rolar.|転がせるスペースがあるボムに向かって歩きます。|굴러갈 공간이 있는 폭탄 쪽으로 걸어가세요.
Punch|Golpe|Soco|パンチ|펀치
Face an adjacent bomb. Press {z}, {x}, {c}, or {b} on mobile.|Mira hacia una bomba contigua. Pulsa {z}, {x} o {c}. En móvil, pulsa {b}.|Fique de frente para uma bomba ao lado. Aperte {z}, {x} ou {c}. No celular, aperte {b}.|隣のボムに向かって {z}・{x}・{c} のいずれかを押します。スマホでは {b}。|바로 옆 폭탄을 바라보고 {z}, {x}, {c} 중 하나를 누르세요. 모바일에서는 {b}를 누르세요.
Throw|Lanzar|Arremessar|投げる|던지기
Stand on your planted bomb. Press {space} or {a} again to throw.|Párate sobre una bomba que colocaste y vuelve a pulsar {space} o {a} para lanzarla.|Fique sobre a bomba que colocou e aperte {space} ou {a} de novo para arremessar.|置いたボムの上でもう一度 {space} または {a} を押すと投げられます。|설치한 폭탄 위에서 {space} 또는 {a}를 한 번 더 누르면 던져요.
{wasd} or {arrows} move · {space} plant / throw · {punch} punch|{wasd} o {arrows} mover · {space} colocar / lanzar · {punch} golpear|{wasd} ou {arrows} mover · {space} colocar / arremessar · {punch} socar|{wasd} または {arrows} で移動 · {space} で設置・投げる · {punch} でパンチ|{wasd} 또는 {arrows} 이동 · {space} 설치 / 던지기 · {punch} 펀치
Columns|Columnas|Colunas|列柱の間|기둥의 전당
Brick Vault|Bóveda de ladrillo|Câmara de tijolos|レンガの地下室|벽돌 금고
Tidal Keep|Fortaleza de las mareas|Fortaleza das marés|潮の砦|조수 요새
Sand Ruins|Ruinas de arena|Ruínas de areia|砂の遺跡|모래 유적
Cavern|Caverna|Caverna|洞窟|동굴
GO!|¡VAMOS!|VAI!|スタート！|시작!
HURRY UP!|¡RÁPIDO!|DEPRESSA!|急げ！|서둘러!
Hurry up! Falling blocks are closing the arena.|¡Rápido! Los bloques reducen la arena.|Depressa! Os blocos estão fechando a arena.|急げ！ 落ちてくるブロックでアリーナが狭くなります。|서둘러요! 떨어지는 블록이 경기장을 좁혀요.
YOU LOSE!|¡PERDISTE!|VOCÊ PERDEU!|負け！|패배!
YOU WIN!|¡GANASTE!|VOCÊ VENCEU!|勝ち！|승리!
DRAW!|¡EMPATE!|EMPATE!|引き分け！|무승부!
You lose! You are now watching the other players.|¡Perdiste! Ahora estás viendo a los otros jugadores.|Você perdeu! Agora você está assistindo aos outros jogadores.|負けました。他のプレイヤーを観戦しています。|졌어요! 이제 다른 플레이어를 관전해요.
{color} TEAM|EQUIPO {color}|EQUIPE {color}|{color}チーム|{color} 팀
{winner} WINS!|¡GANA {winner}!|{winner} VENCEU!|{winner}の勝ち！|{winner} 승리!
The last bombers went down together.|Los últimos jugadores cayeron al mismo tiempo.|Os últimos jogadores caíram juntos.|最後に残ったプレイヤーが同時に倒れました。|마지막 플레이어들이 동시에 쓰러졌어요.
{team} is the last team standing.|{team} es el último equipo en pie.|{team} foi a última equipe de pé.|最後に残ったのは{team}です。|{team}이 마지막까지 살아남았어요.
P{slot} ({color}) is the last bomber standing.|P{slot} ({color}) es el último jugador en pie.|P{slot} ({color}) foi o último jogador de pé.|P{slot}（{color}）が最後まで残りました。|P{slot}({color})이 마지막까지 살아남았어요.
The round has ended.|La ronda terminó.|A rodada acabou.|対戦が終わりました。|라운드가 끝났어요.
Next round starts shortly.|La siguiente ronda empieza pronto.|A próxima rodada começa em instantes.|まもなく次の対戦が始まります。|곧 다음 라운드가 시작돼요.
Watching · Next round|Mirando · Próxima ronda|Assistindo · Próxima rodada|観戦中 · 次の対戦から参加|관전 중 · 다음 라운드
Spectating|En modo espectador|Modo espectador|観戦中|관전 중
Next round|Próx. ronda|Próx. rodada|次の対戦|다음 라운드
Waiting for player|Esperando jugador|Aguardando jogador|参加待ち|참가 대기
OPEN|LIBRE|VAGA|空き|빈자리
Hearts|Corazones|Corações|ハート|하트
Bomb capacity|Capacidad de bombas|Limite de bombas|ボムの上限|폭탄 한도
Flame range|Alcance de explosión|Alcance da explosão|爆風の範囲|폭발 범위
Movement speed|Velocidad de movimiento|Velocidade de movimento|移動速度|이동 속도
Bomb kick|Patada a la bomba|Chute de bomba|ボムキック|폭탄 킥
Power glove|Guante de fuerza|Luva de força|パワーグローブ|파워 글러브
Watching until next round|Mirando hasta la próxima ronda|Assistindo até a próxima rodada|次の対戦まで観戦中|다음 라운드까지 관전 중
Entered the round|Entró en la ronda|Entrou na rodada|対戦に参加しました|라운드에 참가했어요
Player {slot}, {color}|Jugador {slot}, {color}|Jogador {slot}, {color}|プレイヤー{slot}、{color}|플레이어 {slot}, {color}
you|tú|você|自分|나
teammate|compañero de equipo|colega de equipe|味方|아군
Survival average appears after 10 completed multiplayer rounds.|La media de supervivencia aparece al completar 10 rondas multijugador.|A média de sobrevivência aparece após 10 rodadas multijogador concluídas.|対戦を10回完了すると平均生存率が表示されます。|멀티플레이 10라운드를 완료하면 평균 생존율이 표시돼요.
{value} of opponents outlasted over the last 10 rounds|Sobreviviste al {value} de los rivales en las últimas 10 rondas|Você sobreviveu por mais tempo que {value} dos adversários nas últimas 10 rodadas|直近10回の対戦で相手の{value}より長く生存|최근 10라운드에서 상대의 {value}보다 오래 생존했어요
{capacity} bombs · {speed} speed · {range} flame|{capacity} bombas · {speed} velocidad · {range} alcance|{capacity} bombas · {speed} velocidade · {range} alcance|爆弾{capacity}・速度{speed}・火力{range}|폭탄 {capacity} · 속도 {speed} · 화력 {range}
Measuring ping|Midiendo latencia|Medindo latência|遅延を測定中|지연 시간 측정 중
{value} milliseconds round-trip|{value} milisegundos de ida y vuelta|{value} milissegundos de ida e volta|往復{value}ミリ秒|왕복 {value}밀리초
Reconnecting|Reconectando|Reconectando|再接続中|다시 연결 중
Reconnected|Reconectado|Reconectado|再接続しました|다시 연결됐어요
Knocked out|Eliminado|Eliminado|脱落|탈락
Unlimited hearts|Corazones ilimitados|Corações ilimitados|ハート無限|하트 무제한
{ability} unlocked|{ability} disponible|{ability} disponível|{ability}が使えます|{ability} 사용 가능
{ability} locked|{ability} bloqueado|{ability} bloqueado|{ability}は使えません|{ability} 사용 불가
{color} bomber|Bombardero {color}|Bombardeiro {color}|{color}ボンバー|{color} 봄버
white|blanco|branco|白|흰색
black|negro|preto|黒|검은색
green|verde|verde|緑|초록색
blue|azul|azul|青|파란색
yellow|amarillo|amarelo|黄|노란색
red|rojo|vermelho|赤|빨간색
purple|morado|roxo|紫|보라색
orange|naranja|laranja|オレンジ|주황색
Left game · Normal Zone|Salida de partida · Normal Zone|Saída da partida · Normal Zone|退出 · ノーマルゾーン|게임 나가기 · 노멀 존
You left the game|Saliste de la partida|Você saiu da partida|対戦から退出しました|게임에서 나갔어요
Play again|Volver a jugar|Jogar de novo|もう一度遊ぶ|다시 하기
Play now|Jugar ahora|Jogar agora|今すぐ遊ぶ|지금 하기
Session recap|Resumen de la sesión|Resumo da sessão|セッション結果|세션 요약
Session replay|Repetición de la sesión|Replay da sessão|セッションのリプレイ|세션 리플레이
The game was reset|La partida se reinició|A partida foi reiniciada|対戦がリセットされました|게임이 초기화됐어요
Loading session recap…|Cargando resumen…|Carregando resumo…|セッション結果を読み込み中…|세션 요약을 불러오는 중…
This session recap is no longer available.|El resumen de esta sesión ya no está disponible.|O resumo desta sessão não está mais disponível.|このセッション結果は公開を終了しました。|이 세션 요약은 더 이상 볼 수 없어요.
This session recap is unavailable.|El resumen de esta sesión no está disponible.|O resumo desta sessão não está disponível.|このセッション結果を表示できません。|이 세션 요약을 볼 수 없어요.
This session has no saved win clips.|Esta sesión no tiene clips de victorias guardados.|Esta sessão não tem clipes de vitória salvos.|このセッションに保存された勝利クリップはありません。|이 세션에는 저장된 승리 클립이 없어요.
Win replays|Repeticiones de victorias|Replays de vitórias|勝利リプレイ|승리 리플레이
Replay session|Sesión de la repetición|Sessão do replay|リプレイのセッション|리플레이 세션
Older session|Sesión anterior|Sessão anterior|前のセッション|이전 세션
Newer session|Sesión siguiente|Sessão seguinte|次のセッション|다음 세션
This session|Esta sesión|Esta sessão|このセッション|이 세션
Match replay|Repetición de la partida|Replay da partida|対戦リプレイ|경기 리플레이
Pause|Pausar|Pausar|一時停止|일시 정지
Play all|Ver todo|Ver tudo|通し再生|전체 재생
Heart loss|Pérdida de corazón|Perda de coração|ハート減少|하트 손실
Highlights|Momentos|Destaques|ハイライト|하이라이트
Highlight {letter}|Momento {letter}|Destaque {letter}|ハイライト{letter}|하이라이트 {letter}
Finish|Final|Final|決着|결승 장면
Match {number} / {total}|Partida {number} / {total}|Partida {number} / {total}|試合 {number} / {total}|경기 {number} / {total}
Previous match|Partida anterior|Partida anterior|前の試合|이전 경기
Next match|Siguiente partida|Próxima partida|次の試合|다음 경기
This replay is unavailable.|Esta repetición no está disponible.|Este replay não está disponível.|このリプレイは再生できません。|이 리플레이를 볼 수 없어요.
Replay playback is unavailable.|No se puede reproducir la repetición.|Não foi possível carregar o replay.|リプレイを再生できません。|리플레이를 재생할 수 없어요.
Export the moment as a silent GIF|Exportar el momento como GIF sin sonido|Exportar o momento como GIF sem som|この場面を音声なしのGIFで保存|이 장면을 무음 GIF로 내보내기
Making GIF…|Creando GIF…|Criando GIF…|GIFを作成中…|GIF 만드는 중…
Making a cropped GIF of this moment.|Creando un GIF recortado de este momento.|Criando um GIF recortado deste momento.|この場面を切り抜いたGIFを作成しています。|이 장면을 잘라 GIF를 만들고 있어요.
GIF download started.|Se inició la descarga del GIF.|O download do GIF começou.|GIFのダウンロードを開始しました。|GIF 다운로드를 시작했어요.
GIF export failed. Try again.|No se pudo exportar el GIF. Intenta de nuevo.|Não foi possível exportar o GIF. Tente de novo.|GIFの作成に失敗しました。もう一度お試しください。|GIF를 만들지 못했어요. 다시 시도해 주세요.
Enable audio|Activar sonido|Ativar áudio|音声を有効にする|오디오 켜기
Standings|Clasificación|Classificação|順位表|순위표
Rank|Puesto|Posição|順位|순위
Player|Jugador|Jogador|プレイヤー|플레이어
Wins|Victorias|Vitórias|勝利数|승리 횟수
Share replay|Compartir repetición|Compartilhar replay|リプレイを共有|리플레이 공유
Close sharing|Cerrar opciones para compartir|Fechar opções de compartilhamento|共有を閉じる|공유 닫기
Share this replay|Comparte esta repetición|Compartilhe este replay|このリプレイを共有|이 리플레이 공유
Anyone with the link can watch this session.|Cualquiera con el enlace puede ver esta sesión.|Quem tiver o link pode assistir a esta sessão.|リンクを知っている人は誰でもこのセッションを観戦できます。|링크가 있는 누구나 이 세션을 볼 수 있어요.
Replay link|Enlace de repetición|Link do replay|リプレイへのリンク|리플레이 링크
Copy link|Copiar enlace|Copiar link|リンクをコピー|링크 복사
Send|Enviar|Enviar|送信|보내기
Creating link…|Creando enlace…|Criando link…|リンクを作成中…|링크 만드는 중…
The replay link could not be created.|No se pudo crear el enlace.|Não foi possível criar o link.|リプレイのリンクを作成できませんでした。|리플레이 링크를 만들지 못했어요.
Link copied.|Enlace copiado.|Link copiado.|リンクをコピーしました。|링크를 복사했어요.
Copy the selected link.|Copia el enlace seleccionado.|Copie o link selecionado.|選択したリンクをコピーしてください。|선택한 링크를 복사하세요.
Use Copy link to share this replay.|Usa Copiar enlace para compartir esta repetición.|Use Copiar link para compartilhar este replay.|「リンクをコピー」からリプレイを共有できます。|링크 복사로 이 리플레이를 공유하세요.
Bomberman Online replay|Repetición de Bomberman Online|Replay de Bomberman Online|ボンバーマンオンラインのリプレイ|봄버맨 온라인 리플레이
`.trim().split('\n').map(row => row.split('|'));
  const messages = new Map(rows.map(([source, ...translations]) => [source, translations[column]]));
  const token = /\{([a-z]+)\}/gi;

  function t(source, values = {}) {
    return (messages.get(source) ?? source).replace(token, (part, key) =>
      Object.hasOwn(values, key) ? values[key] : part);
  }

  window.ArenaI18n = { t, locale, language };
  document.documentElement.lang = locale;
  if (language === 'en') return;

  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const key = node.data.trim();
    if (messages.has(key)) node.data = node.data.replace(key, () => t(key));
  }
  for (const element of document.querySelectorAll('[aria-label], [title], [placeholder]')) {
    for (const attr of ['aria-label', 'title', 'placeholder']) {
      const key = element.getAttribute(attr);
      if (messages.has(key)) element.setAttribute(attr, t(key));
    }
  }
  for (const element of document.querySelectorAll('[data-i18n]')) {
    const parts = new Map(Array.from(element.querySelectorAll('[data-i18n-part]'), part => [part.dataset.i18nPart, part]));
    const text = t(element.dataset.i18n);
    element.replaceChildren(...text.split(token).map((part, i) => i % 2 ? parts.get(part) : part));
  }
})();
