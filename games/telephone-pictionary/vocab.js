// Simple, commonly understood words used for the optional suggestions on the original phrase.
import { SUGGESTED_ADJECTIVES } from "./adjectives.js";
export const FIELD_LABELS = ["Adjective", "Noun", "Verb-ing", "Connector", "Noun"];
const OWN_ADJECTIVES = ["tiny","giant","angry","sleepy","shiny","hairy","frozen","dizzy","fancy","grumpy","happy","hungry","invisible","jolly","lazy","messy","noisy","purple","rusty","sneaky","soggy","spooky","stinky","wobbly","brave","clumsy","famous","flying","golden","magic"];
export const VOCAB = [
  [...new Set([...OWN_ADJECTIVES, ...SUGGESTED_ADJECTIVES])],
  ["dinosaur","pirate","wizard","chicken","robot","granny","penguin","monkey","dragon","teacher","ghost","cowboy","banana","octopus","astronaut","clown","princess","snowman","detective","mermaid","elephant","burglar","farmer","giraffe","vampire","ninja","hamster","sheep","knight","baby"],
  ["riding","eating","chasing","juggling","painting","dancing","fixing","hugging","kicking","singing","washing","throwing","building","carrying","catching","cooking","driving","fishing","hiding","launching","planting","racing","selling","sailing","tickling","wearing","stealing","flying","baking","rescuing"],
  ["a","the","one","two","an","some","his","her","my","our"],
  ["bicycle","pizza","umbrella","volcano","sandwich","castle","trampoline","submarine","toaster","rainbow","bathtub","skateboard","pancake","balloon","guitar","spaceship","cactus","lighthouse","wheelbarrow","hot dog","tractor","piano","snowball","treasure","kite","ladder","donut","canoe","helmet","sofa"],
];
