import { CarrierRide } from '../lines/CarrierRide';
import { findOther, nextOther, type Other, otherIn } from '../lines/others';
import { OtherRide } from '../lines/OtherRide';
import { OthersPanel } from '../lines/OthersPanel';
import { RiverOnMap } from '../lines/RiverOnMap';
import { RiverPanel } from '../lines/RiverPanel';
import { useRiver } from '../lines/useRiver';
import { eachOnce, isThere, spotOfOther, useTraffic } from '../lines/traffic';
import { placeAt, wayOf } from '../lines/way';
import { LandSigns } from '../map/LandSigns';
import type { Line } from '../lines/api';
import { useLandsOnMap } from '../lines/landMap';
import { LineSigns } from '../map/LineSigns';
import { useLines } from '../lines/useLines';
import { coloursOfCompany, yardsOnLand } from './landYards';
import { hourOf } from '../yard/light';
import { northOf } from '../yard/north';
import { expectedAt, weatherAt } from '../ride/company';
import { type ComponentProps, type CSSProperties, memo, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Address } from '../address';
import { CityWeather } from '../almanac/AlmanacCards';
import { disasterIn } from '../almanac/almanac';
import { WeatherMap } from '../map/WeatherMap';
import type { Almanac, City, Closure, Driver, GreatRoad, Heard, Trouble, Truck, Yard, YardOnMap } from '../api';
import { CbRadio } from '../cb/CbRadio';
import { Cities, Places } from '../cities';
import { canFetchIn, trucksOnMap, visibleCities } from '../fleet';
import { plural } from '../format';
import { useFuel } from '../fuel/fuel';
import { CityFuel } from '../fuel/Prices';
import type { Market } from '../hooks/useMarket';
import { DrivenRoads } from '../roads/DrivenRoads';
import { useRoads } from '../hooks/useRoads';
import { useSize } from '../hooks/useSize';
import { useSwitch } from '../hooks/useSwitch';
import { Icon } from '../Icon';
import { usePostcards } from '../cards/postcards';
import { postsOf, useBorders } from '../border/borders';
import { BorderSigns } from '../border/BorderSigns';
import { SightSigns } from '../cards/SightSigns';
import { GreatRoadSigns } from '../collections/GreatRoadSigns';
import { type CityMark, CitySigns } from '../map/CitySigns';
import { ClosedSigns } from '../map/ClosedSigns';
import type { Look } from '../map/look';
import { CarOnMap } from '../car/CarOnMap';
import { DrivePanel } from '../car/DrivePanel';
import { useSights } from '../car/Seen';
import { useCar } from '../car/useCar';
import { useCarWay } from '../car/useCarWay';
import { fromAddress, inAddress } from '../car/words';
import { type Camera, MapView, type View } from '../map/MapView';
import { useNear } from '../map/near';
import { PlaceSigns } from '../map/PlaceSigns';
import { RadioSigns } from '../map/RadioSigns';
import type { LngLat } from '../map/style';
import { Traffic, standOf } from '../map/Traffic';
import { ServiceSigns } from '../map/ServiceSigns';
import { parkedAt } from '../stop/parked';
import { SiteSigns } from '../map/SiteSigns';
import { StopSigns } from '../map/StopSigns';
import { TroubleSigns } from '../map/TroubleSigns';
import { TruckCard } from '../map/TruckCard';
import { YardSigns } from '../map/YardSigns';
import { isLocal } from '../names';
import { go, leave } from '../navigation';
import type { Notes } from '../notebook';
import { lineOf, positionAt, roadIdsOf } from '../progress';
import { Ride, WarmRide } from '../ride/Ride';
import { type Service, jobOf, openCalls, positionOf } from '../service/service';
import { standingIn, useTrailers } from '../trailers/trailers';
import { typeName, vehicleTypes } from '../vehicles';
import type { Season } from '../yard/outside';
import { SitePanel } from '../yards/SitePanel';
import { ferries, placeOfShip, shipsAt } from '../ferry/ferries';
import { FerrySigns } from '../ferry/FerrySigns';
import { shipId } from '../ferry/ships';
import { shipsOnLand } from '../ferry/onLand';
import { HomeSign } from '../home/HomeSign';
import { standsOf } from '../map/rows';
import { placesAround } from '../map/start';
import { useHome } from '../home/useHome';
import { type Wish, useFreeSites, useYardMap } from '../yards/sites';
import { CityLoads, SendTruck, useHeld } from './Freight';
import { Seen } from './Notebook';

interface Props {
  isShown: boolean;
  address: Address;
  cities: City[];
  greatRoads?: readonly GreatRoad[];
  /** Of all companies. */
  trucks: Truck[];
  fleet: Truck[];
  companyId: number;
  homeCity: string;
  /** The own ones. Null until they are loaded. */
  yards: Yard[] | null;
  /** Changes with the yards of everybody. */
  yardMap: number | null;
  /** Service trucks, and who waits for them. */
  service: Service;
  balance: number | null;
  market: Market;
  notes: Notes | null;
  /** Null until it is loaded. */
  almanac: Almanac | null;
  /** What is on the roads. */
  troubles: Trouble[];
  /** Stops that are closed now. */
  closed: Closure[];
  /** What drivers have warned of. */
  radio: Heard[];
  /** Changes with what other players say on the CB radio. Null with a server that has none. */
  cb: number | null;
  /** Who works for the company. Empty until it is loaded. */
  crew: Driver[];
  season: Season;
  /** The time in the game at a moment, in milliseconds. */
  gameTimeAt: (now: number) => number;
  isPhone: boolean;
  /** Game hours per real hour. */
  speed: number;
  now: () => number;
  /** The same once a second, for texts. */
  tick: number;
}

/** What stands beside the map covers this much of it: a part of the width, or of the height on a phone. See .beside. */
const besideWidth = 400;
const besideShare = 0.6;
/** While the player chooses a place, the map needs more. See .site-panel. */
const sitesShare = 0.52;

/** With the space above it. See .truck-card. */
const cardHeight = 420;
const troubleCardHeight = 260;
const callCardHeight = 460;

/** The mouse can run over a long list. Only where it stays, the road is loaded and the map moves. */
const settlesIn = { road: 150, camera: 400 };

const noLines: readonly Line[] = [];
/** The map with all trucks. It is kept while other panels are open, so that it opens at once and where it was, but it does nothing until then. */
export const MapPanel = memo(function MapPanel({ isShown, address, cities, greatRoads, trucks, fleet, companyId, homeCity, yards, yardMap, service, balance, market, notes, almanac, troubles, closed, radio, cb, crew, season, gameTimeAt, isPhone, speed, now, tick }: Props) {
  const lines = useLines();
  const ownCar = useCar();
  const isDriving = isShown && address.isCar === true && !!ownCar?.car;
  const carGoal = isDriving && !ownCar.car!.trip ? fromAddress(address.to) : undefined;
  const carWay = useCarWay(carGoal && address.to, `${ownCar?.car?.at?.lon},${ownCar?.car?.at?.lat}`);
  const sightsToSee = useSights(isDriving);
  const [byId, places] = [useContext(Cities), useContext(Places)];
  const panel = useRef<HTMLElement>(null);
  const size = useSize(panel);
  const [camera, setCamera] = useState<Camera | null>(null);
  const city = isShown && address.city !== undefined ? byId.get(address.city) : undefined;

  // A place for a yard
  const { landIn, moves, site: siteId } = address;
  const wish = useMemo((): Wish | null => {
    const yard = moves === undefined ? null : yards?.find((y) => y.id === moves);
    return !isShown ? null : yard ? { city: yard.city, yard } : landIn !== undefined && byId.has(landIn) ? { city: landIn, yard: null } : null;
  }, [isShown, landIn, moves, yards, byId]);
  const land = useFreeSites(wish?.city ?? null, yardMap);
  const everyYard = useYardMap(yardMap);
  const shownYard = isShown && !wish && address.yard !== undefined ? everyYard.find((y) => y.id === address.yard) : undefined;
  const home = useHome(isShown, false)?.address;
  const isHomeShown = isShown && address.flat !== undefined;
  const pick = (site: string) => go({ panel: 'map', landIn, moves, site });
  const openYard = (y: YardOnMap) => {
    const isHome = yards?.find((own) => own.id === y.id)?.isHome;
    go(y.companyId === companyId ? { panel: 'home', ...(!isHome && { yard: y.id }) } : { panel: 'home', visit: y.companyId, yard: y.id });
  };

  const [hasRivals, showRivals] = useSwitch(`truck-dispatch-rivals-${companyId}`);
  const onMap = useMemo(() => trucksOnMap(trucks, companyId, hasRivals), [trucks, companyId, hasRivals]);
  const truck = isShown ? onMap.find((t) => t.id === address.truck) : undefined;
  const isRide = address.isRide === true && truck !== undefined;
  const lineOfRide = isShown && address.isRide && address.carrier !== undefined ? lines?.lines.find((l) => l.carriers.some((c) => c.id === address.carrier)) : undefined;
  const ownRide = lineOfRide?.carriers.find((c) => c.id === address.carrier);
  // The others on the lines where the company has something
  const busy = useMemo(() => (lines?.lines ?? []).filter((l) => l.carriers.length > 0), [lines]);
  const ids = useMemo(() => busy.map((l) => l.id), [busy]);
  const allTraffic = useTraffic(ids, isShown, speed, now);
  const traffic = useMemo(() => eachOnce(allTraffic, ids), [allTraffic, ids]);
  const wantsOther = isShown && (address.isOthers === true || address.other !== undefined);
  const heldOther = useRef<{ key: string; other: Other } | null>(null);
  const foundOther = wantsOther ? findOther(address.other, busy, allTraffic) : undefined;
  if (foundOther) heldOther.current = { key: address.other!, other: foundOther };
  // After it has arrived, the traffic forgets it, and a ride ends in peace.
  const other = foundOther ?? (wantsOther && heldOther.current?.key === address.other ? heldOther.current?.other : undefined);
  const otherRide = address.isRide === true ? other : undefined;
  const isOtherHere = other !== undefined && isThere(other.movement, tick);
  // The water of a river, for one boat
  const riverLine = isShown && address.water !== undefined ? lines?.lines.find((l) => l.id === address.water && l.kind === 'boat') : undefined;
  const riverBoat = riverLine?.carriers.find((c) => c.id === address.carrier) ?? riverLine?.carriers[0];
  const water = useRiver(riverLine, riverBoat, address.needs);
  /** The road beside which it stands, for a ride along. */
  const parkedRoad = isRide ? truck.at?.routeId : undefined;
  const hasFuel = useFuel() !== null;
  const [hasPrices, showPrices] = useSwitch(`truck-dispatch-fuel-prices-${companyId}`);
  const [hasDriven, showDriven] = useSwitch(`truck-dispatch-driven-roads-${companyId}`, false);
  const [hasWeather, showWeather] = useSwitch(`truck-dispatch-weather-map-${companyId}`, false);
  useEffect(() => { if (isShown && address.isRoads) showDriven(true); }, [isShown, address.isRoads]);
  const [followed, setFollowed] = useState<number | null>(null);
  const [isWithCar, setIsWithCar] = useState(false);
  const toggleRivals = () => {
    if (hasRivals && truck && truck.companyId !== companyId) leave();
    showRivals(!hasRivals);
  };

  // The road of a load that the player points at in the list beside the map
  const [pointed, setPointed] = useState<Look | null>(null);
  useEffect(() => () => setPointed(null), [city]); // a list that closes gets no more pointer events
  const settled = useSettled(pointed, settlesIn.road);
  const call = isShown ? openCalls(service.calls, tick).find((c) => c.id === address.call) : undefined;
  const helper = isShown ? service.trucks.find((t) => t.id === address.service && jobOf(t, tick)) : undefined;
  const roads = useRoads(isShown ? [...onMap.flatMap((t) => (t.trip ? roadIdsOf(t.trip) : [])), settled?.routeId, parkedRoad, call?.routeId, ...service.trucks.map((t) => t.job?.routeId)] : []);
  const beside = parkedRoad === undefined ? undefined : roads.get(parkedRoad);
  const parked = useMemo(() => (truck && beside ? parkedAt(truck, beside) : null), [truck, beside]);
  const ridden = isRide ? (truck.at ? parked : truck) : null;
  /** The road of a call or of a service truck that the player looks at. */
  const helpRoad = call?.routeId ?? helper?.job?.routeId ?? null;
  const stays = useSettled(pointed, settlesIn.camera);
  useEffect(() => {
    if (!stays) return;
    const road = stays.routeId !== null && roads.get(stays.routeId);
    camera?.reveal(road ? lineOf(road) : placesOf([stays.from, stays.to]), road && stays.from !== null ? isLocal({ from: stays.from, to: stays.to }) : false);
  }, [stays, camera]);

  // Where the map looks
  const placesOf = (ids: (string | null | undefined)[]) => ids.flatMap((id): LngLat[] => {
    const c = byId.get(id ?? '');
    return c ? [[c.lon, c.lat]] : [];
  });
  useEffect(() => {
    if (!camera || !isShown) return;
    if (city) camera.reveal([[city.lon, city.lat]]);
    else if (landIn === undefined && moves === undefined && address.yard === undefined && address.flat === undefined && address.carrier === undefined && !address.isCar && address.other === undefined && address.ship === undefined && address.water === undefined) camera.settle();
  }, [camera, isShown, city, isPhone]);
  // All free places of the city first, and then the chosen one if it is not in sight.
  const hasSites = Boolean(land.sites?.length);
  useEffect(() => { if (camera && hasSites) camera.reveal(land.sites!.map((s) => [s.lon, s.lat]), true); }, [camera, wish?.city, hasSites, isPhone]);
  const fullCity = land.sites?.length === 0 ? wish?.city : undefined;
  useEffect(() => { if (camera && fullCity) camera.goTo(placesOf([fullCity])[0]!, undefined, true); }, [camera, fullCity]);
  const chosenSite = land.sites?.find((s) => s.id === siteId);
  useEffect(() => { if (camera && chosenSite) camera.reveal([[chosenSite.lon, chosenSite.lat]]); }, [camera, chosenSite?.id]);
  useEffect(() => { if (camera && shownYard) camera.goClose([shownYard.site.lon, shownYard.site.lat]); }, [camera, shownYard?.id, shownYard?.site.id]);
  useEffect(() => { if (camera && isHomeShown && home) camera.goClose([home.lon, home.lat]); }, [camera, isHomeShown, home?.id]);
  const wayOfCarrier = riverLine ?? (isShown ? lines?.lines.find((l) => l.carriers.some((c) => c.id === address.carrier)) : undefined);
  useEffect(() => { if (camera && wayOfCarrier) camera.showAll(wayOfCarrier.points); }, [camera, address.carrier, address.water, wayOfCarrier?.id]);
  useEffect(() => {
    const ship = address.ship !== undefined && shipsAt(ferries(), gameTimeAt(now())).find((s) => shipId(s) === address.ship);
    if (camera && isShown && ship) camera.reveal([placeOfShip(ship)]);
  }, [camera, isShown, address.ship]);
  const isOtherKnown = other !== undefined;
  useEffect(() => {
    if (!camera || !other || address.isRide) return;
    const { way, meters } = spotOfOther(other.movement, wayOf(other.line.points, other.line.meters), now());
    camera.reveal([placeAt(way, meters)]);
  }, [camera, address.other, isOtherKnown]);
  const hasHelpRoad = helper !== undefined && roads.has(helper.job!.routeId);
  useEffect(() => {
    if (!camera || !(call || (helper && hasHelpRoad))) return;
    const at: LngLat = call ? [call.lon, call.lat] : positionOf(helper!.job!, roads.get(helper!.job!.routeId)!, now());
    camera.goTo(at, [0, Math.max(0, callCardHeight - (size?.height ?? 0) / 2)], true); // their roads are short
  }, [camera, call?.id, helper?.id, hasHelpRoad]);
  /** The truck that the player has found on the map already, or that the map has gone to. */
  const seen = useRef<number | undefined>(undefined);
  const onRoad = truck?.trip ? positionAt(truck.trip, roads, now()) : undefined;
  const isPlaced = truck !== undefined && (!truck.trip || onRoad !== undefined);
  useEffect(() => {
    if (!truck) {
      seen.current = undefined;
      setFollowed(null);
    }
    if (!camera || !isPlaced || seen.current === truck.id) return;
    seen.current = truck.id;
    const isShort = truck.trip !== null && isLocal(truck.trip);
    const isNear = isShort || camera.isNear();
    const parked = standOf(truck, standsOf(onMap, companyId, isNear ? 'near' : 'region', truck.id).get(truck.id)?.row ?? 0, isNear, byId, places);
    // The card hangs below the truck, so on a small screen the truck stands a little higher than the middle.
    const up = Math.max(0, cardHeight - (size?.height ?? 0) / 2);
    if (onRoad) camera.goTo(onRoad, [0, up], isShort);
    else if (parked) camera.goTo(parked.at, [parked.shift[0], parked.shift[1] + up], isShort);
  }, [camera, truck?.id, isPlaced]);
  const select = (id: number) => {
    // On a phone the truck moves to the middle, because its card needs the room.
    if (!isPhone) seen.current = id;
    go({ panel: 'map', truck: id });
  };

  const present = troubles.filter((t) => t.endsAt > tick);
  const trouble = isShown ? present.find((t) => t.id === address.trouble) : undefined;
  const closure = isShown ? closed.find((c) => c.id === address.closed) : undefined;
  // Old warnings say nothing any more, and nobody tells that they are over.
  const warnings = radio.filter((h) => h.until > tick);
  const heard = isShown ? warnings.find((h) => h.id === address.radio) : undefined;
  const closedIds = useMemo(() => new Set(closed.map((c) => c.stop.id)), [closed]);
  const { places: sights } = usePostcards();
  const borders = useBorders();
  const sight = isShown ? sights.find((p) => p.id === address.place) : undefined;
  const border = isShown ? borders.find((b) => b.region === address.border) : undefined;
  const gate = border && postsOf(border.line)?.main;
  /** What has a pin at the road and an open card. */
  const spot = trouble ?? closure?.stop ?? heard ?? sight ?? (gate && { lon: gate[0], lat: gate[1] });
  const spotId = trouble ? `trouble-${trouble.id}` : closure ? `closed-${closure.id}` : heard ? `radio-${heard.id}` : sight ? `place-${sight.id}` : gate && `border-${address.border}`;
  useEffect(() => {
    if (!camera || !spot) return;
    const at: LngLat = [spot.lon, spot.lat];
    if (isPhone) camera.goTo(at, [0, Math.max(0, troubleCardHeight - (size?.height ?? 0) / 2)]);
    else camera.reveal([at]);
  }, [camera, spotId]);

  const free = useMemo((): View => ({
    left: (city || wish || isDriving || riverLine || (wantsOther && !otherRide)) && !isPhone ? besideWidth : 0, top: 0, right: size?.width ?? 0, bottom: (size?.height ?? 0) * (!isPhone ? 1 : city ? 1 - besideShare : wish || isDriving || riverLine || (wantsOther && !otherRide) ? 1 - sitesShare : 1),
  }), [size, city, wish !== null, isDriving, wantsOther && !otherRide, riverLine?.id, isPhone]);
  const marks = useMemo(() => new Map([...market.visible].map((c): [string, CityMark] => {
    const offers = market.usable.get(c)?.length;
    return [c, offers ? { offers, label: `${plural(offers, 'offer')} for your vehicles there` } : { label: 'one of your vehicles is here or on its way' }];
  })), [market.visible, market.usable]);
  const trailers = useTrailers();
  const standing = useMemo(() => standingIn(trailers), [trailers]);
  const company = coloursOfCompany(fleet);
  // The land in 3D gets a new list only when one can see something else, and not with every second.
  const built = yardsOnLand(yards, everyYard, fleet, trailers, companyId, now());
  const looks = built.map((y) => `${y.id} ${y.at.join()} ${y.key}`).join('\n');
  const onLand = useMemo(() => built, [looks]);
  const landsThere = useLandsOnMap(lines?.lines ?? noLines, company, isShown, now(), (id) => { const place = cities.flatMap((c) => c.places).find((p) => p.id === id); return place && [place.lon, place.lat]; }, yardMap);
  const waiting = fleet.flatMap((t) => (t.trip ? [] : t.cityId ?? [])).sort().join();
  const own = useMemo(() => new Set([homeCity, ...waiting.split(',')]), [homeCity, waiting]);
  const dry = useMemo(() => new Set(cities.filter((c) => disasterIn(almanac, c.id)).map((c) => c.id)), [cities, almanac]);
  const [held, hold] = useHeld(market.byCity);
  const start = useMemo(() => placesAround(cities, [homeCity, ...(yards ?? []).map((y) => y.city)]), [cities, homeCity, (yards ?? []).map((y) => y.city).join()]);

  return (
    <section ref={panel} className={isShown ? 'panel map-panel' : 'panel map-panel is-resting'} aria-label="Map" data-panel="map" tabIndex={-1}
      style={{ '--free-left': `${free.left}px`, '--free-bottom': `${(size?.height ?? 0) - free.bottom}px` } as CSSProperties}>
      {size && (
        <MapView ref={setCamera} cities={cities} free={free} airAt={(place) => ({ hour: hourOf(gameTimeAt(now())), day: Math.floor(gameTimeAt(now()) / 86_400_000), outside: { season, ...weatherAt(almanac, cities, place), ...northOf(place[1]), next: expectedAt(almanac, cities, place), ...(almanac?.airLuck?.[0] && { airLuck: almanac.airLuck[0] }) } })} yards={onLand} lands={landsThere} needsLand={ownRide !== undefined || otherRide !== undefined} className={pointed ? 'has-lit-road' : ''} onMoved={() => setFollowed(null)}
          start={start} tools={(<>
            <button type="button" className="tool map-switch" aria-label="My roads" aria-pressed={hasDriven}
              title={`My roads: ${hasDriven ? 'shown' : 'hidden'}`} onClick={() => showDriven(!hasDriven)}><Icon name="roads" /></button>
            {hasFuel && <button type="button" className="tool map-switch" aria-label="Fuel prices" aria-pressed={hasPrices}
              title={`Fuel prices from near by: ${hasPrices ? 'shown' : 'hidden'}`} onClick={() => showPrices(!hasPrices)}><Icon name={hasPrices ? 'fuel' : 'noFuel'} /></button>}
            {almanac && <button type="button" className="tool map-switch" aria-label="Weather" aria-pressed={hasWeather}
              title={`Weather and wind: ${hasWeather ? 'shown' : 'hidden'}`} onClick={() => showWeather(!hasWeather)}><Icon name="clouds" /></button>}
            {busy.length > 0 && <button type="button" className="tool map-switch" aria-label="Others on the lines" aria-pressed={wantsOther}
              title="Trains, planes and boats of others" onClick={() => (wantsOther ? leave({ panel: 'map' }) : go({ panel: 'map', isOthers: true }))}><Icon name="rail" /></button>}
            <button type="button" className="tool map-switch" aria-label="Vehicles of other companies" aria-pressed={hasRivals}
              title={`Vehicles of other companies: ${hasRivals ? 'shown' : 'hidden'}`} onClick={toggleRivals}><Icon name={hasRivals ? 'trucks' : 'noRivals'} /></button>
          </>)}>
          {(map) => (
            <>
              <Signs map={map} cities={cities} marks={marks} trailers={standing} own={own} dry={dry} offers={market.usable} lit={pointed} chosen={city?.id} isBare={wish !== null} onSelect={(id) => { if (!wish) go({ panel: 'map', city: id }); }} />
              <YardSigns map={map} cities={cities} list={everyYard} companyId={companyId} chosen={shownYard?.id} onSelect={wish ? null : openYard} />
              {isShown && hasWeather && almanac && !wish && !isRide && !ownRide && !otherRide && <WeatherMap map={map} almanac={almanac} cities={cities} hour={hourOf(gameTimeAt(now()))} today={Math.floor(gameTimeAt(now()) / 86_400_000)} />}
              {home && !wish && <HomeSign map={map} at={home} isChosen={isHomeShown} />}
              {wish && land.sites && <SiteSigns map={map} sites={land.sites} chosen={siteId} left={free.left} onSelect={pick} />}
              {/* Whoever looks for a place sees only what matters for it. */}
              {!wish && <>
              {isShown && hasDriven && <DrivenRoads map={map} fleet={fleet} onSee={address.isRoads ? camera?.showAll : undefined} />}
              {isShown && address.isBadges && greatRoads && <GreatRoadSigns map={map} roads={greatRoads} fleet={fleet} onSee={camera?.showAll} />}
              <BorderSigns map={map} selected={isShown ? address.border : undefined} onSelect={(region) => (region === address.border ? leave() : go({ panel: 'map', border: region }))} onClose={() => leave()} />
              <SightSigns map={map} fleet={fleet} selected={sight} now={tick} onSelect={(id) => (id === address.place ? leave() : go({ panel: 'map', place: id }))} onClose={() => leave()} />
              <StopSigns map={map} isShown={isShown} hasPrices={hasPrices} closed={closedIds} />
              <ClosedSigns map={map} list={closed} selected={closure} now={tick} onSelect={(id) => (id === address.closed ? leave() : go({ panel: 'map', closed: id }))} onClose={() => leave()} />
              <TroubleSigns map={map} list={present} selected={trouble} speed={speed} now={tick} onSelect={(id) => (id === address.trouble ? leave() : go({ panel: 'map', trouble: id }))} onClose={() => leave()} />
              <RadioSigns map={map} list={warnings} selected={heard} now={tick} onSelect={(id) => (id === address.radio ? leave() : go({ panel: 'map', radio: id }))} onClose={() => leave()} />
              <ServiceSigns map={map} isShown={isShown && !isRide} service={service} companyId={companyId} everybody={trucks} roads={roads} call={call} truck={helper} speed={speed} now={now} tick={tick}
                onCall={(id) => (id === address.call ? leave() : go({ panel: 'map', call: id }))} onTruck={(id) => (id === address.service ? leave() : go({ panel: 'map', service: id }))} onClose={() => leave()} />
              {lineOfRide && ownRide && <CarrierRide key={ownRide.id} map={map} line={lineOfRide} carrier={ownRide} quick={speed} now={now} tick={tick} onClose={() => go({ panel: 'trucks', line: lineOfRide.id, carrier: ownRide.id })} />}
              {ownCar?.car && !isRide && <CarOnMap map={map} camera={camera} car={ownCar.car} isShown={isShown} isChoosing={isDriving} to={carGoal} quote={carWay.quote} sights={sightsToSee.data ?? null} now={now} tick={tick} isFollowing={isWithCar && isDriving} free={free}
                onOpen={() => go({ panel: 'map', isCar: true })} onPick={([lon, lat]) => go({ panel: 'map', isCar: true, to: inAddress({ lon, lat }) })} />}
              <FerrySigns map={map} isShown={isShown && !isRide} fleet={fleet} selected={isShown ? address.ship : undefined} speed={speed} gameTimeAt={gameTimeAt} now={now} tick={tick}
                onSelect={(id) => (id === address.ship ? leave() : go({ panel: 'map', ship: id }))} onClose={() => leave()} />
              {lines && !isRide && !wish && <LandSigns map={map} lines={lines.lines} company={company} />}
              {riverLine && water.river && water.needsCm !== null && <RiverOnMap map={map} line={riverLine} river={water.river} day={water.day} needsCm={water.needsCm} />}
              {otherRide && <OtherRide key={address.other} map={map} other={otherRide} quick={speed} now={now} tick={tick} next={nextOther(busy.flatMap((line) => (traffic.get(line.id) ?? []).map((movement) => ({ line, movement }))), tick, otherRide)}
                onNext={({ line, movement }) => go({ panel: 'map', other: otherIn(line.id, movement.id), isRide: true })} onClose={() => go({ panel: 'map', ...(isOtherHere ? { other: address.other } : { isOthers: true }) })} />}
              {lines && <LineSigns map={map} isShown={isShown && !isRide} selected={address.carrier} lines={lines.lines} company={company} now={now} tick={tick} ships={() => shipsOnLand(gameTimeAt, now())} traffic={traffic} other={isOtherHere || otherRide ? other : undefined} onOther={wish || isDriving ? undefined : (line, id) => go({ panel: 'map', other: otherIn(line, id) })} onSelect={(line, carrier) => go({ panel: 'trucks', line, carrier })} />}
              <Traffic map={map} isShown={isShown && !isRide} trucks={onMap} companyId={companyId} roads={roads} lit={pointed?.routeId ?? helpRoad} selected={truck?.id ?? null}
                isFollowing={followed !== null && followed === truck?.id} free={free} now={now} tick={tick} onSelect={select}
                card={truck && !isRide && (
                  <><WarmRide truck={truck} isMine={truck.companyId === companyId} roads={roads} cities={cities} speed={speed} now={now} />
                  <TruckCard key={truck.id} truck={truck} isMine={truck.companyId === companyId} now={tick} balance={balance} isFollowing={followed === truck.id}
                    onFollow={(on) => setFollowed(on ? truck.id : null)} onClose={() => leave()} /></>
                )} />
              </>}
            </>
          )}
        </MapView>
      )}
      {isDriving && <DrivePanel own={{ ...ownCar, car: ownCar.car! }} to={carGoal && address.to} quote={carWay.quote} error={carWay.error} onAskAgain={carWay.askAgain} balance={balance} now={tick}
        isFollowing={isWithCar} onFollow={setIsWithCar} onLook={() => { const at = ownCar.car!.at; if (at) camera?.goClose([at.lon, at.lat]); }} />}
      {riverLine && <RiverPanel line={riverLine} river={water.river} error={water.error} onRetry={water.reload} boat={riverBoat} needsCm={water.needsCm} as={water.as} crossesAt={water.crossesAt} day={water.day} onDay={water.setDay} />}
      {wantsOther && !otherRide && <OthersPanel lines={busy} traffic={traffic} other={isOtherHere ? other : undefined} isGone={address.other !== undefined && !isOtherHere && traffic.size > 0} quick={speed} now={tick} />}
      {wish && (
        <SitePanel key={wish.city} wish={wish} sites={land.sites} error={land.error} onReload={land.reload} chosen={siteId} onChoose={pick} yards={yards ?? []} balance={balance}
          onDone={(id) => (wish.yard ? leave({ panel: 'map', yard: id }) : leave({ panel: 'home', yard: id }))} onClose={() => leave({ panel: 'home', isLand: true })} />
      )}
      {city && (
        <aside className="beside details" aria-label={city.name} tabIndex={-1}>
          <button type="button" className="tool" aria-label={`Close ${city.name}`} title="Close (Escape)" onClick={() => leave()}><Icon name="close" /></button>
          <div className="scroll">
            {market.visible.has(city.id) ? (
              <div {...hold}>
                {vehicleTypes.filter((v) => fleet.some((t) => t.type === v && (canFetchIn(t, city.id) || visibleCities([t]).has(city.id)))).map((v, i) => (
                  <CityLoads key={v} city={city.id} vehicle={v} title={i === 0 ? `${city.name}: ${v} loads` : `${typeName[v]} loads`} market={market} held={held} sorting="perKm" notes={notes} fleet={fleet} onLight={setPointed} />
                ))}
              </div>
            ) : (
              <section className="market">
                <header><h3>{city.name}</h3></header>
                <SendTruck city={city.id} fleet={fleet} />
              </section>
            )}
            <CityFuel city={city.id} />
            <CityWeather almanac={almanac} city={city.id} />
            {notes?.has(city.id) && <Seen city={city.id} notes={notes} />}
          </div>
        </aside>
      )}
      {ridden && (
        <Ride truck={ridden} isPhone={isPhone} isMine={ridden.companyId === companyId} crew={crew} helpers={service.trucks} yards={everyYard} cities={cities} almanac={almanac} season={season} speed={speed} gameTimeAt={gameTimeAt} now={now} tick={tick} onClose={() => leave()} />
      )}
      {cb !== null && truck?.companyId === companyId && !wish && !city && <CbRadio key={truck.id} vehicle={truck.id} companyId={companyId} news={cb} now={now} tick={tick} isPhone={isPhone} isRide={ridden !== null} />}
    </section>
  );
}, (a, b) => !a.isShown && !b.isShown);

/** The cities, and their places when the player looks from near by. */
function Signs({ offers, lit, isBare, ...props }: Omit<ComponentProps<typeof CitySigns>, 'near' | 'unmarked' | 'lit'> & { /** Without the places. */ isBare: boolean } & Pick<ComponentProps<typeof PlaceSigns>, 'offers' | 'lit'>) {
  const near = useNear(props.map, props.cities);
  return (
    <>
      <CitySigns {...props} unmarked="freight not visible" lit={lit} near={near} />
      {near && !isBare && <PlaceSigns map={props.map} near={near} offers={offers} lit={lit} onSelect={props.onSelect} />}
    </>
  );
}

/** A value that has not changed for a moment. */
function useSettled<T>(value: T | null, after: number): T | null {
  const [settled, setSettled] = useState<T | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), after);
    return () => clearTimeout(timer);
  }, [value, after]);
  return settled;
}
