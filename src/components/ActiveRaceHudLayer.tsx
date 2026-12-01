import React from 'react';
import { useHudSnapshot } from '../game/hudStore';
import type {
  AiPaceOrder,
  ErsMode,
  MfdPage,
  PitServiceAction,
  PitStrategy,
  SpectatorCameraMode,
  TireCompound,
  TrackSpec,
} from '../game/types';
import type { TouchSteerStyle } from '../game/settings';
import { ControlsBriefingCard } from './ControlsBriefingCard';
import { RaceHUD } from './RaceHUD';
import { TouchControlsOverlay } from './TouchControlsOverlay';

interface ActiveRaceHudLayerProps {
  visible: boolean;
  trackId: string;
  customTrack?: TrackSpec;
  playerCarId: string;
  mandatoryServiceStop: boolean;
  muted: boolean;
  touchControlsActive: boolean;
  touchSteerStyle: TouchSteerStyle;
  isAiRaceSession: boolean;
  spectatorCameraMode: SpectatorCameraMode;
  showControlsBriefing: boolean;
  briefingDismissed: boolean;
  specialLabel?: string;
  mfdPage: MfdPage;
  onDismissBriefing: () => void;
  onCycleMfd: () => void;
  onCycleTcLevel: () => void;
  onTriggerFlashback: () => void;
  onOpenPhotoMode: () => void;
  onChangePitStrategy: (strategy: PitStrategy) => void;
  onRequestPitStop: (action: PitServiceAction, nextCompound?: TireCompound) => boolean;
  onCycleCamera: () => void;
  onToggleSpectatorCameraMode: () => void;
  onCycleSpectatedCar: (dir: 1 | -1) => void;
  onSelectSpectatedCar: (carId: string) => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onReturnToTitle: () => void;
  onCycleErsMode: () => void;
  onAdjustBrakeBalance: (delta: number) => void;
  onSetAiPaceOrder: (carId: string, order: AiPaceOrder) => void;
  onSetAiErsMode: (carId: string, mode: ErsMode) => void;
  onCallAiOnTrackService: (carId: string, action: PitServiceAction, compound?: TireCompound) => void;
}

export const ActiveRaceHudLayer = React.memo(function ActiveRaceHudLayer(props: ActiveRaceHudLayerProps) {
  const hud = useHudSnapshot();
  if (!props.visible || !hud) return null;

  return (
    <>
      <RaceHUD
        hud={hud}
        trackId={props.trackId}
        customTrack={props.customTrack}
        playerCarId={props.playerCarId}
        mandatoryServiceStop={props.mandatoryServiceStop}
        muted={props.muted}
        touchControlsActive={props.touchControlsActive}
        mfdPage={props.mfdPage}
        onCycleMfd={props.onCycleMfd}
        onCycleTcLevel={props.onCycleTcLevel}
        onTriggerFlashback={props.onTriggerFlashback}
        onOpenPhotoMode={props.onOpenPhotoMode}
        onChangePitStrategy={props.onChangePitStrategy}
        onRequestPitStop={props.onRequestPitStop}
        onCycleCamera={props.onCycleCamera}
        onToggleSpectatorCameraMode={props.onToggleSpectatorCameraMode}
        onCycleSpectatedCar={props.onCycleSpectatedCar}
        onSelectSpectatedCar={props.onSelectSpectatedCar}
        onToggleMute={props.onToggleMute}
        onTogglePause={props.onTogglePause}
        onReturnToTitle={props.onReturnToTitle}
        onCycleErsMode={props.onCycleErsMode}
        onAdjustBrakeBalance={props.onAdjustBrakeBalance}
        onSetAiPaceOrder={props.onSetAiPaceOrder}
        onSetAiErsMode={props.onSetAiErsMode}
        onCallAiOnTrackService={props.onCallAiOnTrackService}
      />
      {props.showControlsBriefing &&
        !props.briefingDismissed &&
        !props.isAiRaceSession &&
        hud.countdown > 0 && (
          <ControlsBriefingCard carId={props.playerCarId} onDismiss={props.onDismissBriefing} />
        )}
      <TouchControlsOverlay
        visible={props.touchControlsActive}
        steerStyle={props.touchSteerStyle}
        isFreecam={props.isAiRaceSession && props.spectatorCameraMode === 'freecam'}
        isAiRace={props.isAiRaceSession}
        specialLabel={props.specialLabel}
        specialActive={hud.specialActive}
        specialCharge={hud.specialCharge}
      />
    </>
  );
});
