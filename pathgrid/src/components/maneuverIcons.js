import {
  ArrowUp, Building2, CornerUpLeft, CornerUpRight, DoorClosed, DoorOpen, Flag, Footprints, MoveVertical, Navigation, Undo2,
} from 'lucide-react';

/** Icon per direction maneuver (see aStarEngine.buildDirections). */
const MANEUVER_ICONS = Object.freeze({
  depart: Navigation,
  straight: ArrowUp,
  continue: ArrowUp,
  left: CornerUpLeft,
  right: CornerUpRight,
  'u-turn': Undo2,
  'change-floor': MoveVertical,
  'change-building': Building2,
  'exit-building': DoorOpen,
  'enter-building': DoorClosed,
  outdoor: Footprints,
  arrive: Flag,
});

export const maneuverIcon = (maneuver) => MANEUVER_ICONS[maneuver] ?? ArrowUp;

export default MANEUVER_ICONS;
