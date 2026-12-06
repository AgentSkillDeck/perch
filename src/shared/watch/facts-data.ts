/**
 * Did-you-know facts: 15 verified, kid-safe animal facts per species plus 10
 * Perch feature tips. Every entry carries a source URL (Wikipedia or a zoo /
 * university page); tests/watch/facts.test.ts enforces that. Dragon facts are
 * about real lizards (Komodo dragons, Draco, bearded and frilled lizards).
 * Slime facts are about slime moulds. Keep facts well-established; when a
 * number is debated, round it and say "about".
 */

export interface Fact {
  id: string;
  /** species id, or 'perch' for feature tips */
  species: string;
  text: string;
  source: string;
}

const F = (species: string, n: number, text: string, source: string): Fact => ({ id: `${species}-${String(n).padStart(2, '0')}`, species, text, source });

const W = (page: string) => `https://en.wikipedia.org/wiki/${page}`;

export const FACTS: Fact[] = [
  // cat
  F('cat', 1, 'cats can swivel each ear about 180°. they have around 30 muscles per ear for it.', W('Cat_senses')),
  F('cat', 2, 'cats sleep about 12 to 16 hours a day. this is called "being a cat".', W('Cat')),
  F('cat', 3, 'a group of cats is a clowder.', W('Cat')),
  F('cat', 4, 'cats see in dim light thanks to a mirror layer behind the retina, the tapetum lucidum. that is the eye-shine.', W('Tapetum_lucidum')),
  F('cat', 5, "cats can't taste sweetness. their sweet receptor gene is broken.", W('Cat_senses')),
  F('cat', 6, 'cats have whiskers on the backs of their front legs too, for feeling prey they hold.', W('Cat_senses')),
  F('cat', 7, 'a house cat can sprint at about 48 km/h. for about ten seconds. then it needs a lie-down.', W('Cat')),
  F('cat', 8, 'a purr is a low rumble, roughly 25 to 150 Hz.', W('Purr')),
  F('cat', 9, 'most adult cats are lactose intolerant. the saucer of milk is a myth with consequences.', W('Cat')),
  F('cat', 10, 'that open-mouthed "disgusted" face is the flehmen response: pulling a smell over a second scent organ in the roof of the mouth.', W('Flehmen_response')),
  F('cat', 11, 'kittens start showing the righting reflex (landing feet first) at about 3 to 4 weeks old.', W('Cat_righting_reflex')),
  F('cat', 12, 'cats were living with people in the Near East around 9,500 years ago, going by a burial on Cyprus.', W('Cat')),
  F('cat', 13, 'the standard cat has 18 toes: five on each front paw, four on each back paw.', W('Polydactyl_cat')),
  F('cat', 14, 'kittens are born with blue eyes; the adult colour comes in over the first weeks.', W('Kitten')),
  F('cat', 15, 'cats have a third eyelid, the nictitating membrane, that sweeps across the eye from the inner corner.', W('Nictitating_membrane')),

  // dog
  F('dog', 1, 'a dog nose has well over a hundred million scent receptors. a human nose has about six million.', W('Dog')),
  F('dog', 2, 'dogs were the first animal people domesticated, more than 15,000 years ago, before farming.', W('Domestication_of_the_dog')),
  F('dog', 3, 'dogs sweat mostly through their paw pads, and cool off by panting.', W('Dog_anatomy')),
  F('dog', 4, "the Basenji doesn't bark the usual way. it yodels.", W('Basenji')),
  F('dog', 5, "dogs see fewer colours than people: mostly blues and yellows. red and green look alike to them.", W('Dog_anatomy')),
  F('dog', 6, 'puppies are born with their eyes and ears sealed. both open at around two weeks.', W('Puppy')),
  F('dog', 7, 'the greyhound is the fastest dog, reaching about 70 km/h.', W('Greyhound')),
  F('dog', 8, 'dogs have about 1,700 taste buds. people have around 9,000. which explains some of their food choices.', W('Dog_anatomy')),
  F('dog', 9, 'Newfoundland dogs have webbed feet and were bred to work in water.', W('Newfoundland_dog')),
  F('dog', 10, 'studies found dogs wag more to their right when something feels good, and more to the left when unsure.', W('Tail_wagging_by_dogs')),
  F('dog', 11, 'Laika, a Moscow street dog, was the first animal to orbit Earth, in 1957.', W('Laika')),
  F('dog', 12, "a dog's normal body temperature is about 38 to 39 °C, warmer than ours.", W('Dog_anatomy')),
  F('dog', 13, 'dogs hear much higher pitches than we do, up to around 45 kHz. that is what dog whistles use.', W('Hearing_range')),
  F('dog', 14, 'there are more than 300 recognised dog breeds.', W('Dog_breed')),
  F('dog', 15, 'chocolate is poisonous to dogs because of theobromine, which they break down very slowly.', W('Theobromine_poisoning')),

  // dragon (real lizards)
  F('dragon', 1, 'the Komodo dragon is the largest living lizard, up to about 3 metres long. a real dragon, no wings, still terrifying.', W('Komodo_dragon')),
  F('dragon', 2, 'Komodo dragons can run about 20 km/h in short bursts. do not race one.', W('Komodo_dragon')),
  F('dragon', 3, 'Komodo dragons have venom glands in their lower jaw. scientists found this in 2009. before that everyone blamed bacteria.', W('Komodo_dragon')),
  F('dragon', 4, 'female Komodo dragons can lay fertile eggs with no male around. it is called parthenogenesis.', W('Komodo_dragon')),
  F('dragon', 5, 'Komodo dragons smell with a forked tongue and can track a meal from several kilometres away on the wind.', W('Komodo_dragon')),
  F('dragon', 6, 'Komodo dragons swim well and have crossed between islands.', W('Komodo_dragon')),
  F('dragon', 7, 'young Komodo dragons live in trees to stay away from the adults, who would eat them.', W('Komodo_dragon')),
  F('dragon', 8, '"flying dragons" are real: Draco lizards glide between trees on skin stretched over long ribs.', W('Draco_(lizard)')),
  F('dragon', 9, 'bearded dragons puff out and darken the spiky "beard" under their chin to look big.', W('Pogona')),
  F('dragon', 10, 'a Komodo dragon can eat up to 80% of its own body weight in one meal. then it lies in the sun to digest.', W('Komodo_dragon')),
  F('dragon', 11, 'wild Komodo dragons live only on a few Indonesian islands, including Komodo itself.', W('Komodo_dragon')),
  F('dragon', 12, 'Komodo dragons were first described by Western science in 1912. the rumours came first.', W('Komodo_dragon')),
  F('dragon', 13, 'a Komodo dragon has about 60 serrated teeth, and grows new ones all its life.', W('Komodo_dragon')),
  F('dragon', 14, 'the frilled lizard fans out a big frill around its neck, then runs away on its hind legs.', W('Frilled_lizard')),
  F('dragon', 15, 'Komodo dragons can live about 30 years.', W('Komodo_dragon')),

  // duck
  F('duck', 1, 'duck feet stay unfrozen on ice thanks to counter-current heat exchange: warm blood going down heats the cold blood coming back up.', W('Countercurrent_exchange')),
  F('duck', 2, 'ducks waterproof their feathers with oil from the preen gland near the tail. water off a duck\'s back, literally.', W('Uropygial_gland')),
  F('duck', 3, 'a male duck is a drake, a female is a hen or a duck, and the small ones are ducklings.', W('Duck')),
  F('duck', 4, 'ducklings can swim and feed themselves within hours of hatching.', W('Precociality')),
  F('duck', 5, 'ducks can sleep with one eye open, resting one half of the brain at a time.', W('Unihemispheric_slow-wave_sleep')),
  F('duck', 6, 'the mallard drake\'s glossy green head fades after breeding, when he moults into dull "eclipse" plumage.', W('Mallard')),
  F('duck', 7, 'almost all domestic ducks descend from the mallard.', W('Domestic_duck')),
  F('duck', 8, 'the edges of a duck\'s bill have comb-like lamellae that strain food out of the water.', W('Duck')),
  F('duck', 9, 'dabbling ducks tip up, tail in the air, to feed underwater without diving.', W('Dabbling_duck')),
  F('duck', 10, 'the Muscovy duck is the one domestic duck not descended from the mallard.', W('Muscovy_duck')),
  F('duck', 11, 'mallards moult all their flight feathers at once and cannot fly for a few weeks each year.', W('Mallard')),
  F('duck', 12, 'bread is junk food for ducks. peas, oats and greens are better treats.', W('Duck')),
  F('duck', 13, 'ducks live on every continent except Antarctica.', W('Duck')),
  F('duck', 14, 'wood ducks nest in tree holes. the ducklings jump out on their first day, from high up, and bounce.', W('Wood_duck')),
  F('duck', 15, 'the "a duck\'s quack doesn\'t echo" claim is a myth. it echoes. it has been tested.', W('Duck')),

  // penguin
  F('penguin', 1, 'wild penguins live only in the Southern Hemisphere. the Galápagos penguin gets as far north as the equator.', W('Penguin')),
  F('penguin', 2, 'emperor penguins are the tallest, around 1.1 to 1.2 metres.', W('Emperor_penguin')),
  F('penguin', 3, 'emperor penguins have dived deeper than 500 metres and held their breath over 20 minutes.', W('Emperor_penguin')),
  F('penguin', 4, 'emperor penguin dads balance the egg on their feet through the Antarctic winter, about two months, without eating.', W('Emperor_penguin')),
  F('penguin', 5, 'the black back and white belly are camouflage: dark from above, light from below.', W('Penguin')),
  F('penguin', 6, 'penguins drink seawater. a gland above each eye pulls the salt out and it drips off the beak.', W('Salt_gland')),
  F('penguin', 7, 'gentoo penguins are the fastest swimming penguins, about 36 km/h.', W('Gentoo_penguin')),
  F('penguin', 8, 'penguins "porpoise": leaping out of the water while swimming fast, to breathe without slowing down.', W('Penguin')),
  F('penguin', 9, 'the little penguin is the smallest, about 33 cm tall.', W('Little_penguin')),
  F('penguin', 10, 'emperor penguins huddle against the cold and take turns in the warm middle.', W('Emperor_penguin')),
  F('penguin', 11, "penguins can't fly in air, but their wings are stiff flippers and they fly underwater.", W('Penguin')),
  F('penguin', 12, 'penguins toboggan: flopping on the belly and pushing with feet and flippers across the ice.', W('Penguin')),
  F('penguin', 13, 'Adélie penguins build nests out of pebbles, and sometimes steal them from the neighbours.', W('Ad%C3%A9lie_penguin')),
  F('penguin', 14, 'king penguin chicks are so brown and fluffy that early explorers thought they were a different species.', W('King_penguin')),
  F('penguin', 15, 'African penguins bray like donkeys, which earned them the nickname "jackass penguin".', W('African_penguin')),

  // frog
  F('frog', 1, "frogs don't drink with their mouths. they absorb water through a patch of skin on the belly.", W('Frog')),
  F('frog', 2, 'frogs use their eyes to swallow: the eyeballs sink down and push food along.', W('Frog')),
  F('frog', 3, 'the goliath frog is the biggest, over 30 cm long and about 3 kg.', W('Goliath_frog')),
  F('frog', 4, 'one of the smallest vertebrates is a frog, Paedophryne amauensis, about 7.7 mm long.', W('Paedophryne_amauensis')),
  F('frog', 5, 'wood frogs survive being partly frozen in winter and thaw out in spring.', W('Wood_frog')),
  F('frog', 6, 'frogs shed their skin regularly, and usually eat it.', W('Frog')),
  F('frog', 7, 'some frogs can jump more than 20 times their own body length.', W('Frog')),
  F('frog', 8, 'tadpoles breathe with gills, then grow lungs and legs and lose the tail. that is metamorphosis.', W('Frog')),
  F('frog', 9, 'poison dart frogs get their toxins from their diet. ones raised in captivity are mostly harmless.', W('Poison_dart_frog')),
  F('frog', 10, 'glass frogs have see-through bellies. you can watch the heart beat.', W('Glass_frog')),
  F('frog', 11, 'frogs don\'t give you warts. warts come from a human virus.', W('Wart')),
  F('frog', 12, 'male frogs call by inflating a vocal sac like a balloon.', W('Frog')),
  F('frog', 13, 'frogs live on every continent except Antarctica.', W('Frog')),
  F('frog', 14, 'tree frogs have sticky toe pads and can climb glass.', W('Tree_frog')),
  F('frog', 15, 'toads are frogs too. "toad" just means the dry, warty kind.', W('Frog')),

  // slime (slime moulds)
  F('slime', 1, "slime moulds aren't fungi, plants or animals. they are amoeba-like protists.", W('Slime_mold')),
  F('slime', 2, 'the yellow slime mould Physarum is one giant cell with many nuclei. it can grow bigger than a dinner plate.', W('Physarum_polycephalum')),
  F('slime', 3, 'Physarum can solve a maze, growing along the shortest path between two bits of oatmeal.', W('Physarum_polycephalum')),
  F('slime', 4, 'given oat flakes laid out like Tokyo\'s suburbs, a slime mould grew a network much like the real rail map.', W('Physarum_polycephalum')),
  F('slime', 5, 'Physarum has about 720 mating types. so, roughly 720 sexes.', W('Physarum_polycephalum')),
  F('slime', 6, 'slime moulds can learn to ignore a harmless nuisance like salt, and pass that on by fusing with another slime mould.', W('Physarum_polycephalum')),
  F('slime', 7, 'the "dog vomit" slime mould looks like scrambled eggs on garden mulch. harmless. unfortunate name.', W('Fuligo_septica')),
  F('slime', 8, 'dog vomit slime mould can soak up high levels of zinc without harm.', W('Fuligo_septica')),
  F('slime', 9, 'slime moulds move by pumping their insides back and forth, a pulse every minute or two.', W('Physarum_polycephalum')),
  F('slime', 10, 'when food runs out, a slime mould grows little stalks with spores and starts over somewhere else.', W('Slime_mold')),
  F('slime', 11, 'cellular slime moulds live as separate amoebae, then crowd together into a crawling "slug" when they are hungry.', W('Dictyostelium_discoideum')),
  F('slime', 12, 'the Dictyostelium slug crawls towards light and warmth.', W('Dictyostelium_discoideum')),
  F('slime', 13, 'some slime moulds farm: they carry bacteria with them and seed them at the new spot.', W('Dictyostelium_discoideum')),
  F('slime', 14, 'a dried-out slime mould (a sclerotium) can wake up again when it gets wet, even after months.', W('Physarum_polycephalum')),
  F('slime', 15, 'in 2019 the Paris zoo exhibited a slime mould as "the blob". it has no brain and 720 sexes. people queued.', W('Physarum_polycephalum')),

  // bunny
  F('bunny', 1, "a rabbit's teeth never stop growing. chewing hay keeps them worn down.", W('Rabbit')),
  F('bunny', 2, 'rabbits see almost all the way around them, with a small blind spot right in front of the nose.', W('Rabbit')),
  F('bunny', 3, 'a baby rabbit is a kit, a male a buck, a female a doe.', W('Rabbit')),
  F('bunny', 4, 'a happy rabbit does a "binky": a jump with a twist in the air.', W('Domestic_rabbit')),
  F('bunny', 5, 'rabbits eat their own soft night droppings to digest food a second time. efficient. unglamorous.', W('Rabbit')),
  F('bunny', 6, 'rabbits thump a back foot to warn the others of danger.', W('Rabbit')),
  F('bunny', 7, "rabbits aren't rodents. they are lagomorphs, with an extra pair of small upper teeth.", W('Lagomorpha')),
  F('bunny', 8, 'hares are born furry with eyes open. rabbits are born hairless and blind.', W('Hare')),
  F('bunny', 9, 'European rabbits dig burrow networks called warrens.', W('European_rabbit')),
  F('bunny', 10, "rabbits can't vomit. that is why what they eat matters so much.", W('Rabbit')),
  F('bunny', 11, 'the Flemish Giant rabbit can weigh more than 7 kg.', W('Flemish_Giant_rabbit')),
  F('bunny', 12, 'rabbit ears shed heat. big ears are a built-in radiator.', W('Rabbit')),
  F('bunny', 13, 'two dozen rabbits were released in Australia in 1859. they spread across the continent.', W('Rabbits_in_Australia')),
  F('bunny', 14, 'wild rabbits usually live a year or two. a pet rabbit can live 8 to 12 years.', W('Domestic_rabbit')),
  F('bunny', 15, 'rabbits are crepuscular: most active at dawn and dusk.', W('Rabbit')),

  // hamster
  F('hamster', 1, 'hamster cheek pouches reach back to the shoulders. groceries go in there.', W('Hamster')),
  F('hamster', 2, 'hamsters are mostly active in the evening and at night.', W('Hamster')),
  F('hamster', 3, 'nearly every pet golden hamster descends from one litter found near Aleppo, Syria, in 1930.', W('Golden_hamster')),
  F('hamster', 4, 'the word "hamster" comes from the German "hamstern", to hoard.', W('Hamster')),
  F('hamster', 5, 'adult Syrian hamsters are solitary and need to live alone.', W('Golden_hamster')),
  F('hamster', 6, 'the Roborovski dwarf hamster is the smallest, about 5 cm long.', W('Roborovski_dwarf_hamster')),
  F('hamster', 7, 'hamsters have poor eyesight and rely on smell and whiskers.', W('Hamster')),
  F('hamster', 8, 'hamster front teeth grow all their lives.', W('Hamster')),
  F('hamster', 9, 'a hamster can run several kilometres a night on its wheel.', W('Hamster_wheel')),
  F('hamster', 10, 'the European hamster is the biggest, up to about 35 cm, and it is critically endangered.', W('European_hamster')),
  F('hamster', 11, 'hamsters mark territory with scent glands: on the flanks for Syrians, on the belly for dwarfs.', W('Hamster')),
  F('hamster', 12, 'a golden hamster pregnancy lasts only about 16 days.', W('Golden_hamster')),
  F('hamster', 13, 'in the cold some hamsters go into torpor, a short hibernation-like sleep.', W('Hamster')),
  F('hamster', 14, 'the winter white dwarf hamster turns white in winter.', W('Djungarian_hamster')),
  F('hamster', 15, 'the golden hamster was first described by science in 1839.', W('Golden_hamster')),

  // guinea pig
  F('guineapig', 1, "when happy, guinea pigs hop straight up, often again and again. it's called popcorning.", W('Guinea_pig')),
  F('guineapig', 2, 'a wheek is the loud whistle a guinea pig makes when its owner or its food turns up.', W('Guinea_pig')),
  F('guineapig', 3, 'a guinea pig makes a bubbling purr when it enjoys being petted or held.', W('Guinea_pig')),
  F('guineapig', 4, 'a guinea pig chatters its teeth as a warning, usually with its head raised.', W('Guinea_pig')),
  F('guineapig', 5, "like humans, guinea pigs can't make their own vitamin C. it has to come from their food.", W('Guinea_pig')),
  F('guineapig', 6, 'guinea pig molars keep growing all their lives, so they need plenty of grass and hay.', W('Guinea_pig')),
  F('guineapig', 7, 'domestic guinea pigs are not found in the wild. their closest relatives are wild cavies.', W('Guinea_pig')),
  F('guineapig', 8, 'wild cavies live in small groups called herds. baby guinea pigs are called pups.', W('Guinea_pig')),
  F('guineapig', 9, 'a startled guinea pig either freezes in place or darts for cover.', W('Guinea_pig')),
  F('guineapig', 10, 'guinea pigs are active for long spells with short sleeps in between, day or night.', W('Guinea_pig')),
  F('guineapig', 11, 'pet guinea pigs usually weigh 700 to 1,200 g and are 20 to 25 cm long.', W('Guinea_pig')),
  F('guineapig', 12, 'a pet guinea pig lives four to five years on average, sometimes as long as eight.', W('Guinea_pig')),
  F('guineapig', 13, 'the Abyssinian guinea pig has rosettes in its coat. the Peruvian has long straight hair.', W('Guinea_pig')),
  F('guineapig', 14, 'guinea pigs can learn a path to food and remember it for months.', W('Guinea_pig')),
  F('guineapig', 15, 'wild cavies are most active at dawn and dusk, when predators find them harder to spot.', W('Guinea_pig')),

  // kangaroo
  F('kangaroo', 1, 'moving slowly, a kangaroo uses its tail as a fifth leg. this is called pentapedal locomotion.', W('Kangaroo')),
  F('kangaroo', 2, 'kangaroos are the only large mammals that hop on two legs as their main way of getting about.', W('Kangaroo')),
  F('kangaroo', 3, 'a red kangaroo hops along comfortably at about 20 to 25 km/h, and much faster in short bursts.', W('Kangaroo')),
  F('kangaroo', 4, "springy tendons in a kangaroo's hind legs store energy on each landing and give it back on the next hop.", W('Kangaroo')),
  F('kangaroo', 5, 'a group of kangaroos is called a mob.', W('Kangaroo')),
  F('kangaroo', 6, 'baby kangaroos are called joeys. males are called boomers, and females are called flyers.', W('Kangaroo')),
  F('kangaroo', 7, "a newborn joey is only a few centimetres long, and climbs into its mother's pouch by itself.", W('Red_kangaroo')),
  F('kangaroo', 8, 'a joey usually stays in the pouch for about nine months before it starts to leave it.', W('Kangaroo')),
  F('kangaroo', 9, 'a kangaroo mum can make two different milks at once: one for a tiny joey, one for an older one.', W('Kangaroo')),
  F('kangaroo', 10, 'the red kangaroo is the largest marsupial alive today.', W('Red_kangaroo')),
  F('kangaroo', 11, 'red kangaroos are plant eaters. they mostly eat fresh grasses and other green plants.', W('Red_kangaroo')),
  F('kangaroo', 12, 'to keep cool on hot days, red kangaroos rest in the shade, pant, sweat and lick their forearms.', W('Red_kangaroo')),
  F('kangaroo', 13, 'red kangaroos are mostly active at dusk and at night, and rest in the shade during the day.', W('Red_kangaroo')),
  F('kangaroo', 14, 'kangaroos are good swimmers, and often head for water when something chases them.', W('Kangaroo')),
  F('kangaroo', 15, 'the word kangaroo comes from gangurru, a word in the Guugu Yimithirr language.', W('Kangaroo')),

  // lyrebird
  F('lyrebird', 1, 'most of a male lyrebird\'s song is copied from other birds, such as kookaburras, whipbirds and rosellas.', W('Lyrebird')),
  F('lyrebird', 2, 'there are two kinds of lyrebird: the superb lyrebird and the smaller, rarer Albert\'s lyrebird.', W('Lyrebird')),
  F('lyrebird', 3, 'lyrebirds live only in the forests of south-eastern Australia.', W('Lyrebird')),
  F('lyrebird', 4, 'a male superb lyrebird\'s tail has 16 feathers: two broad lyrates, two thin medians and twelve filmy plumes.', W('Superb_lyrebird')),
  F('lyrebird', 5, 'lyrebirds are named after the lyre, an old harp, because the spread outer tail feathers look like its frame.', W('Lyrebird')),
  F('lyrebird', 6, 'when a male shows off, he throws his tail up over his head like a silver canopy and sings.', W('Superb_lyrebird')),
  F('lyrebird', 7, 'a male superb lyrebird sings and dances on little mounds of earth he clears on the forest floor.', W('Superb_lyrebird')),
  F('lyrebird', 8, 'lyrebirds find food by scratching through the leaf litter with their big strong feet.', W('Lyrebird')),
  F('lyrebird', 9, 'lyrebirds mostly eat insects, spiders and worms from the forest floor.', W('Lyrebird')),
  F('lyrebird', 10, 'lyrebirds hardly fly. they glide down, and climb to their night roost by leaping from branch to branch.', W('Lyrebird')),
  F('lyrebird', 11, 'the superb lyrebird is one of the largest songbirds in the world.', W('Superb_lyrebird')),
  F('lyrebird', 12, 'a female superb lyrebird lays just one egg each year, and raises the chick on her own.', W('Superb_lyrebird')),
  F('lyrebird', 13, 'female lyrebirds sing and copy sounds too, not only the males.', W('Lyrebird')),
  F('lyrebird', 14, 'superb lyrebirds sing most in winter, which is their breeding season.', W('Superb_lyrebird')),
  F('lyrebird', 15, 'the superb lyrebird has been on the Australian ten-cent coin since 1966.', W('Superb_lyrebird')),
  // cockatoo
  F('cockatoo', 1, 'sulphur-crested cockatoos are white all over, with a yellow crest and a pale yellow wash under the wings and tail.', W('Sulphur-crested_cockatoo')),
  F('cockatoo', 2, 'a cockatoo\'s crest goes up when it is excited, surprised or showing off, and lies flat when it is calm.', W('Cockatoo')),
  F('cockatoo', 3, 'Snowball, a sulphur-crested cockatoo, was the first animal shown in an experiment to move to a musical beat (2009).', W('Snowball_(cockatoo)')),
  F('cockatoo', 4, 'a 2019 study counted at least 14 different dance moves from Snowball, from head-bobs to body rolls.', W('Snowball_(cockatoo)')),
  F('cockatoo', 5, 'in Sydney, cockatoos learned to flip open wheelie bins, and the trick spread from suburb to suburb by copying.', W('Sulphur-crested_cockatoo')),
  F('cockatoo', 6, 'people in Sydney have come up with more than 50 ways to keep cockatoos out of their bins. the birds keep up.', W('Sulphur-crested_cockatoo')),
  F('cockatoo', 7, 'parrots shape the sounds of words with their tongues, a bit like people do.', W('Talking_bird')),
  F('cockatoo', 8, 'a sulphur-crested cockatoo\'s best-known call is a loud screech with a little upward flick at the end.', W('Sulphur-crested_cockatoo')),
  F('cockatoo', 9, 'while a flock feeds on the ground, a few cockatoos keep watch from the trees and screech if danger comes.', W('Sulphur-crested_cockatoo')),
  F('cockatoo', 10, 'parrots have two toes pointing forward and two back, which is why they can hang upside down.', W('Zygodactyly')),
  F('cockatoo', 11, 'cockatoos hold food up to their beak with one foot, and sulphur-crested cockatoos usually use the left one.', 'https://phys.org/news/2011-02-polly-parrots-reveal-link-eye.html'),
  F('cockatoo', 12, 'sulphur-crested cockatoos have lived to about 80 years old in captivity.', W('Sulphur-crested_cockatoo')),
  F('cockatoo', 13, 'cockatoos love to chew. a cockatoo\'s beak never stops growing, and chewing keeps it in shape.', W('Cockatoo')),
  F('cockatoo', 14, 'flying cockatoos flap their broad wings and glide for a moment between the flaps.', 'https://ebird.org/species/succoc'),
  F('cockatoo', 15, 'sulphur-crested cockatoos live in Australia, New Guinea and nearby islands, and stay in the same area all year.', W('Sulphur-crested_cockatoo')),

  // Perch tips
  F('perch', 1, "you can squish me. it's allowed. encouraged, even. press and hold.", 'https://github.com/AgentSkillDeck/perch'),
  F('perch', 2, 'double-tap me for my signature trick.', 'https://github.com/AgentSkillDeck/perch'),
  F('perch', 3, 'rub me slowly with the cursor. that counts as petting.', 'https://github.com/AgentSkillDeck/perch'),
  F('perch', 4, 'you can pick me up and throw me. I will land. mostly.', 'https://github.com/AgentSkillDeck/perch'),
  F('perch', 5, 'Ctrl+Alt+Q puts me on Quiet. no bubbles, no sounds, until you say otherwise.', 'https://github.com/AgentSkillDeck/perch'),
  F('perch', 6, 'I sleep during your quiet hours. change them in the tray menu.', 'https://github.com/AgentSkillDeck/perch'),
  F('perch', 7, 'you can give me a name in the tray menu. I will answer to it. probably.', 'https://github.com/AgentSkillDeck/perch'),
  F('perch', 8, 'the tray menu has colours. I come in several.', 'https://github.com/AgentSkillDeck/perch'),
  F('perch', 9, 'the "breathe" trick is a one-minute box-breathing timer. I do it with you.', 'https://github.com/AgentSkillDeck/perch'),
  F('perch', 10, 'Gentle mode turns off the dizzy and faint reactions if the bonk ladder is too much.', 'https://github.com/AgentSkillDeck/perch'),
];

export const FACT_SPECIES = ['cat', 'dog', 'dragon', 'duck', 'penguin', 'frog', 'slime', 'bunny', 'hamster', 'guineapig', 'kangaroo', 'lyrebird', 'cockatoo'] as const;
export const FACTS_PER_SPECIES = 15;
export const PERCH_TIPS = 10;

/**
 * The new dog shapes (retriever, doodle) know every dog fact plus a few about their own breed. Kept out of FACTS, so
 * each species in FACT_SPECIES still has exactly FACTS_PER_SPECIES of its own.
 */
export const BREED_FACTS: Fact[] = [
  F('retriever', 1, "the Labrador's ancestors came from Newfoundland, where St. John's water dogs helped fishermen haul in nets and fish.", W('Labrador_Retriever')),
  F('retriever', 2, 'retrievers are bred to have a "soft mouth": they carry things gently without biting down.', W('Retriever')),
  F('retriever', 3, "a Labrador's thick \"otter tail\" helps it steer when it swims.", W('Labrador_Retriever')),
  F('retriever', 4, 'golden retrievers were first bred in Scotland in the mid-1800s.', W('Golden_Retriever')),
  F('retriever', 5, 'Labradors and golden retrievers are two of the breeds most often trained as guide dogs.', W('Guide_dog')),
  F('doodle', 1, 'the Labradoodle became well known in Australia in 1989, bred as a guide dog for someone with allergies.', W('Labradoodle')),
  F('doodle', 2, 'a Cavoodle (or Cavapoo) is a Cavalier King Charles spaniel crossed with a poodle.', W('Cavapoo')),
  F('doodle', 3, 'poodles were first bred in Germany as water dogs, to fetch ducks from lakes.', W('Poodle')),
  F('doodle', 4, 'poodle coats keep growing and shed very little, so poodle crosses need regular haircuts.', W('Poodle')),
  F('doodle', 5, 'no dog is fully hypoallergenic: low-shedding coats can help some people, but not everyone.', W('Hypoallergenic_dog_breed')),
];

/** The species whose facts a breed also knows. */
const FACT_BASE: Readonly<Record<string, string>> = { retriever: 'dog', doodle: 'dog' };

export function factsFor(species: string): Fact[] {
  const base = FACT_BASE[species];
  if (base) return [...FACTS.filter((f) => f.species === base), ...BREED_FACTS.filter((f) => f.species === species)];
  return FACTS.filter((f) => f.species === species);
}
export function perchTips(): Fact[] {
  return FACTS.filter((f) => f.species === 'perch');
}
