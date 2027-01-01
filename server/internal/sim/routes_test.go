package sim

// The rules of each kind as they are on the first line of that kind, for all tests of ways and traffic.
var (
	trainWay = Train.On(PragueHamburg).Way
	planeWay = Plane.On(PragueVienna).Way
	boatWay  = Boat.On(DresdenMagdeburg).Way
	elbe     = *Boat.On(DresdenMagdeburg).Water
)
