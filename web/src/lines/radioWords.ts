// What the tower, the signal box, the port and the locks say to a plane, a train or a boat, and what its crew answers. The player reads
// all of it in the texts. {me} is who is called, {place} a place, {runway} a runway, {who} another train, and {number} a place in a queue.

/** Who speaks. Everybody else than the crew is called by the name of the place. */
export type Voice = 'tower' | 'box' | 'lock' | 'port' | 'skipper' | 'crew';
export interface Talk { voice: Voice; /** Several ways to say the same. */ says: readonly string[]; /** What the crew says to it. */ answer?: readonly string[] }

export const talks = {
  // Planes
  taxi: { voice: 'tower', says: ['{me}, you can drive to runway {runway}.', '{me}, good day. The way to runway {runway} is free for you.', '{me}, follow the yellow line to runway {runway}, please.'], answer: ['To runway {runway}, {me}.', 'On our way, {me}.'] },
  taxiOther: { voice: 'tower', says: ['{me}, we use runway {runway} now. The other one is closed.', '{me}, the usual runway is closed. Please take runway {runway}.'], answer: ['Runway {runway} then, {me}.', 'Understood. We take runway {runway}.'] },
  ice: { voice: 'tower', says: ['{me}, first we wash the ice off your wings. Please stay where you are.', '{me}, there is ice on your wings. The washing truck is with you.'], answer: ['Thank you. We do not move.', 'Good. Clean wings fly better.'] },
  queue: { voice: 'tower', says: ['{me}, you are number {number} for the take-off.', '{me}, number {number}, please wait.', '{me}, there are others before you. You are number {number}.'], answer: ['Number {number}, {me}.', 'We wait, {me}.'] },
  queueNext: { voice: 'tower', says: ['{me}, you are next. Please wait before the runway.', '{me}, number one. Wait before runway {runway}, please.'], answer: ['We wait before the runway, {me}.', 'Next, {me}. We are ready.'] },
  fireFirst: { voice: 'tower', says: ['{me}, please wait. A plane with an engine fire lands first.', 'To all: a plane with an engine fire comes in first. {me}, please wait.'], answer: ['Of course. We wait.', 'We wait, {me}. Good luck to them.'] },
  takeOff: { voice: 'tower', says: ['{me}, runway {runway} is yours. You are free for the take-off.', '{me}, free for the take-off. Have a good flight.', '{me}, the runway is free. Off you go.'], answer: ['Free for the take-off, {me}.', 'Here we go, {me}.'] },
  climb: { voice: 'tower', says: ['{me}, that was a fine take-off. Goodbye.', '{me}, you are on your way. Have a good flight.', '{me}, the sky is yours now. Goodbye.'], answer: ['Thank you, and goodbye.', 'Until the next time, {me}.'] },
  descent: { voice: 'tower', says: ['{me}, good day. You can come down to {place}.', '{me}, {place} hears you. Please come down slowly.'], answer: ['We come down, {me}.', 'Good day. Down to {place}, {me}.'] },
  circle: { voice: 'tower', says: ['{me}, the runway is not free yet. Please fly a circle.', '{me}, one circle more, please. Somebody is still on the runway.'], answer: ['One circle, {me}.', 'We turn round and look at the town.'] },
  fog: { voice: 'tower', says: ['{me}, there is fog at {place}. Please wait up there.', '{me}, we cannot see the runway from here. Please fly circles until the fog goes.'], answer: ['We wait above the fog, {me}.', 'Understood. We stay up here.'] },
  storm: { voice: 'tower', says: ['{me}, there is a thunderstorm at {place}. Stay away from it and wait, please.', '{me}, nobody lands now because of the thunderstorm. Please wait.'], answer: ['We stay away from it, {me}.', 'We see the lightning. We wait.'] },
  plough: { voice: 'tower', says: ['{me}, we clear the snow from the runway, and it is the only one. Please wait up there.', '{me}, the snow plough is still on our runway. Please fly circles until it is done.'], answer: ['We wait for the plough, {me}.', 'Understood. We see it from up here.'] },
  broken: { voice: 'tower', says: ['{me}, a broken plane stands on our only runway. Please wait up there.', '{me}, the runway is not free. We pull a broken plane away. Please wait.'], answer: ['We wait, {me}. Good luck down there.', 'Understood. We fly circles.'] },
  land: { voice: 'tower', says: ['{me}, runway {runway} is free. You can land.', '{me}, you are free to land on runway {runway}.', '{me}, come in, please. The runway is free.'], answer: ['Free to land, {me}.', 'Runway {runway}, {me}.'] },
  landOther: { voice: 'tower', says: ['{me}, please land on runway {runway}. The other one is closed.', '{me}, runway {runway} for you. The usual one is closed.'], answer: ['Runway {runway}, {me}.', 'The other runway, understood.'] },
  landFirst: { voice: 'tower', says: ['{me}, come straight in. Everybody else waits for you.', '{me}, you land first. The fire brigade is at the runway.'], answer: ['Thank you, {me}. We come straight in.', 'We are on our way down, {me}.'] },
  taxiIn: { voice: 'tower', says: ['{me}, welcome to {place}. Please drive to your place.', '{me}, a good landing. Your place is free.', '{me}, leave the runway, please, and then drive to your place.'], answer: ['Thank you, {me}.', 'To our place, {me}.'] },
  engineFire: { voice: 'crew', says: ['This is {me}. One of our engines is on fire.', '{me} here. We have a fire in one engine, and nobody is hurt.'], answer: ['{me}, we hear you. Tell us what you want to do.', '{me}, understood. What do you need?'] },

  // Trains
  go: { voice: 'box', says: ['{me}, the signal is green. You can go.', '{me}, your way is free. Have a good trip.', '{me}, green for you. Off you go.'], answer: ['Green. We are going, {me}.', 'Thank you. {me} leaves.'] },
  side: { voice: 'box', says: ['{me}, please take the side track at {place}. {who} comes from behind.', '{me}, into the side track, please. {who} wants to pass.', '{me}, wait at {place}, please. {who} is faster than you.'], answer: ['Side track, {me}. Let them pass.', 'We make room, {me}.'] },
  behind: { voice: 'box', says: ['{me}, please wait near {place}. {who} is in front of you.', '{me}, the line ahead is not free yet. {who} is still there.'], answer: ['We wait for it, {me}.', 'We keep our distance, {me}.'] },
  goOn: { voice: 'box', says: ['{me}, the line is free again. You can go on.', '{me}, thank you for waiting. Green for you.', '{me}, your signal is green again.'], answer: ['Green, {me}.', 'On we go, {me}.'] },
  signal: { voice: 'box', says: ['{me}, please wait at the signal before {place}. All tracks are taken.', '{me}, red for you before {place}. There is no free track yet.'], answer: ['Red, {me}. We wait.', 'We stand at the signal, {me}.'] },
  works: { voice: 'box', says: ['{me}, there is work on the line near {place}. Please wait until we call you.', '{me}, people are working on the rails near {place}. Wait, please.'], answer: ['We wait, {me}. Greetings to the workers.', 'Understood, {me}.'] },
  snow: { voice: 'box', says: ['{me}, the snow plough is on the line near {place}. Please wait.', '{me}, there is too much snow near {place}. The plough is at work.'], answer: ['We wait for the plough, {me}.', 'Understood. It is warm in here.'] },
  trainIn: { voice: 'box', says: ['{me}, welcome to {place}. Your track is free.', '{me}, you are there. Please stop below the cranes.'], answer: ['Thank you, {me}. Brakes on.', 'We stand, {me}.'] },
  locomotive: { voice: 'crew', says: ['This is {me}. Our locomotive has stopped.', '{me} here. Something is broken, and we stand on the line.'], answer: ['{me}, understood. Tell us when you can go on.', '{me}, we hear you. Stay where you are.'] },

  // Boats
  sail: { voice: 'port', says: ['{me}, you can leave. Always some water below your keel!', '{me}, ropes off. Have a good trip.', '{me}, the river is free for you.'], answer: ['Ropes off, {me}. Goodbye.', 'Thank you. {me} leaves.'] },
  bend: { voice: 'skipper', says: ['{me}, I come through the bend near {place}. Please wait for me.', '{me}, the bend near {place} is too narrow for both of us. May I go first?'], answer: ['Come through. We wait at the side.', 'Of course. {me} waits.'] },
  bendFree: { voice: 'skipper', says: ['Thank you, {me}. Now it is your turn.', 'I am through. A good trip to you, {me}.'], answer: ['You are welcome. On we go.', 'The same to you.'] },
  bridge: { voice: 'crew', says: ['The bridge near {place} is low. We take in water, so that we fit below it.', 'We are too high for the bridge near {place}. A little water, and we are deeper.'] },
  lockQueue: { voice: 'lock', says: ['{me}, no chamber is free yet. Please wait before the lock.', '{me}, there are boats in both chambers. Please make fast and wait.'], answer: ['We wait, {me}.', 'We make fast before the lock, {me}.'] },
  chamber: { voice: 'lock', says: ['{me}, your chamber is open. Come in slowly.', '{me}, green light for you. Please come into the chamber.', '{me}, it is your turn. Mind the walls, please.'], answer: ['Slowly into the chamber, {me}.', 'We come in, {me}.'] },
  chamberOut: { voice: 'lock', says: ['{me}, the gate is open. Have a good trip.', '{me}, you can leave the lock. Goodbye.'], answer: ['Thank you, {me}. Goodbye.', 'Ropes off, and on we go.'] },
  lock: { voice: 'lock', says: ['{me}, the river is too low today. Please come through the lock.', '{me}, the lock is open for you, because there is little water in the river.'], answer: ['Into the lock, {me}.', 'Thank you. We come in slowly.'] },
  berth: { voice: 'port', says: ['{me}, all cranes at {place} are busy. Please wait outside.', '{me}, there is no free place at the quay yet.'], answer: ['We wait outside, {me}.', 'Understood. We have coffee.'] },
  shallow: { voice: 'crew', says: ['This is {me}. The water is too low for us. We need a second boat.', '{me} here. We lie too deep, and we wait for a second boat.'] },
  night: { voice: 'crew', says: ['The anchor is down. Good night.', 'That is enough for today. Good night, river.', 'The anchor holds, and the light is on. Good night.'] },
  morning: { voice: 'crew', says: ['Good morning. The anchor is up.', 'The night is over, and the coffee is hot. On we go.'] },
  boatIn: { voice: 'port', says: ['{me}, welcome to {place}. Your place at the quay is free.', '{me}, you are there. Please make fast below the crane.'], answer: ['Thank you, {me}. We make fast.', 'Ropes are on, {me}.'] },
  // Ships
  shipSail: { voice: 'port', says: ['{me}, you can leave. Good wind and a quiet sea!', '{me}, ropes off. The pilot is on board.', '{me}, the way out is free for you.'], answer: ['Ropes off, {me}. Goodbye.', 'Thank you. {me} leaves.'] },
  openSea: { voice: 'crew', says: ['The pilot has left us. Now there is only water.', 'This is {me}. We are on the open sea, and the coffee stands still on the table.'] },
  shipFirst: { voice: 'port', says: ['{me}, {who} comes through first. Please wait near {place}.', '{me}, please wait near {place}. It is too narrow for both of you.'], answer: ['We wait, {me}.', 'Of course. {me} waits outside.'] },
  seaStorm: { voice: 'crew', says: ['This is {me}. We keep the bow in the wind and wait for a better day.', '{me} here. It is a bit wet outside, and everybody is well.'] },
  icebreaker: { voice: 'crew', says: ['This is {me}. The ice is too thick for us. We wait for the icebreaker.', '{me} here. White as far as one can see. We wait for the icebreaker.'] },
  behindBreaker: { voice: 'port', says: ['{me}, this is the icebreaker. Please follow me, and not too near.', '{me}, icebreaker here. Stay in my track, please.'], answer: ['We follow you, {me}.', 'In your track, {me}. Thank you.'] },
  shipIn: { voice: 'port', says: ['{me}, welcome to {place}. Your place at the quay is free.', '{me}, good day. The pilot is on the way to you.'], answer: ['Thank you, {me}.', 'We are happy to see land, {me}.'] },
  shipEngine: { voice: 'crew', says: ['This is {me}. Our engine has stopped. We drift a little.', '{me} here. The engine makes a pause, and our engineer does not.'], answer: ['{me}, understood. Tell us if you need a tug.', '{me}, we hear you. Is everybody well?'] },
  looseLoad: { voice: 'crew', says: ['This is {me}. Some of our containers have come loose.', '{me} here. Something moves on deck that should not.'], answer: ['{me}, understood. Be careful out there.'] },
  illPerson: { voice: 'crew', says: ['This is {me}. Somebody on board is ill and needs a doctor.', '{me} here. We need a doctor for one of us.'], answer: ['{me}, we hear you. Help is ready.', '{me}, understood. Tell us what you want to do.'] },
  engineTrouble: { voice: 'crew', says: ['This is {me}. Our engine has stopped, and the anchor is down.', '{me} here. We have trouble with the engine.'], answer: ['{me}, understood. Tell us when you can go on.', '{me}, we hear you. Is everybody well?'] },
} satisfies Record<string, Talk>;
export type Topic = keyof typeof talks;
