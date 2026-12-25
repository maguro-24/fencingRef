# Fencing Analysis App

## Overview

A real-time fencing analysis application built with React, TypeScript, and MoveNet. The application tracks two fencers using pose estimation, analyzes their movement, and predicts right of way based on their actions.

## Features Implemented

### 1. Pose Detection and Movement Tracking
- Uses MoveNet to detect and track fencer body positions.
- Tracks torso position and size to estimate movement.
- Normalizes movement measurements using torso length to make velocity measurements more consistent.
- Maintains a history of movement samples for calculating velocity and displacement.
- Uses linear regression over recent samples to estimate movement velocity.
- Tracks forward and backward movement relative to the opponent.

### 2. Movement Statistics
- Calculates movement displacement over a two-second interval.
- Calculates velocity using recent movement samples.
- Filters out small movements to reduce tracking noise in movement statistics.
- Uses a minimum sample count and time span before calculating velocity.

### 3. Right-of-Way Prediction
- Tracks which fencer currently has predicted right of way.
- Uses movement direction and velocity to help determine who is advancing.
- Uses arm extension and bending angles to identify potential attacks.
- Detects when an attack is established through arm extension while advancing.
- Transfers predicted right of way when an attacking fencer misses or retracts their attack.
- Detects retreating movement and accounts for it when determining right of way.
- Ignores parries when determining right of way.
- Displays the current predicted right-of-way holder and the reasoning behind the prediction.

### 4. Lunge Detection
- Detects lunges using forward movement velocity.
- Records a detected lunge as an attack.
- Transfers predicted right of way to the fencer performing the lunge.
- Uses a reset threshold to prevent one continuous lunge from being detected multiple times.
- Includes simultaneous attack handling when both fencers attack within a short time window.

### 5. Scoring Light Tracking
Records all four possible scoring machine lights:

- Left red
- Left white
- Right green
- Right white

The application no longer relies exclusively on which fencer received a point. It records the individual lights so that the scoring machine's output can be reviewed alongside the predicted right of way.

### 6. Exchange History
- Records each completed exchange.
- Stores the scoring lights activated during the exchange.
- Tracks the predicted right-of-way holder.
- Stores the reasoning behind the prediction.
- Keeps track of the score count.
- Includes an Allez control to begin a new exchange.

## Main Files

| File | Purpose |
|---|---|
| `MoveNetTest.fixed.tsx` | Main interface, MoveNet integration, movement tracking, scoring lights, and exchange history. |
| `movement.ts` | Movement history, velocity, displacement, and position calculations. |
| `rightOfWay.ts` | Right-of-way prediction, attack detection, lunge detection, and prediction transfers. |
| `stats.ts` | Movement statistics and filtering of small movements. |

## Important Configuration Values

### Movement Tracking (`movement.ts`)

| Constant | Value | Purpose |
|---|---:|---|
| `HISTORY_SECONDS` | 4 | Duration of stored movement history. |
| `DISPLACEMENT_SECONDS` | 2 | Time interval for displacement calculations. |
| `VELOCITY_SECONDS` | 0.6 | Time window for velocity calculations. |
| `MIN_VELOCITY_SAMPLES` | 3 | Minimum samples needed for velocity calculations. |
| `MIN_VELOCITY_SPAN` | 0.15 | Minimum time between velocity samples. |

### Right-of-Way Detection (`rightOfWay.ts`)

| Constant | Value | Purpose |
|---|---:|---|
| `EXTENDED_ANGLE` | 150° | Arm extension threshold. |
| `BENT_ANGLE` | 140° | Arm bending threshold. |
| `MIN_ADVANCE_VELOCITY` | 0.04 | Minimum forward velocity for attack recognition. |
| `LUNGE_VELOCITY` | 0.65 | Velocity threshold for lunge detection. |
| `LUNGE_RESET_VELOCITY` | 0.25 | Velocity below which lunge detection can reset. |
| `TIE_SECONDS` | 0.12 | Time window for simultaneous attacks. |

## Current Limitations and Future Improvements

- Right-of-way prediction is heuristic-based and is not yet a complete implementation of official fencing rules.
- Pose-estimation errors can cause small unintended movements to be detected.
- Movement sensitivity may need additional tuning to prevent stationary fencers from appearing to move.
- A velocity deadzone could be added to ignore extremely small calculated velocities.
- Attack detection could be improved by considering more of the fencer's body mechanics and weapon movement.
- Right-of-way decisions should be tested against more real fencing footage.
- Lunge detection thresholds may need adjustment depending on camera angle, distance, and fencing speed.

## Development Notes

The application is designed to provide an estimated right-of-way prediction, not replace an official referee or scoring machine.

Changes should be tested against real fencing footage to make sure movement tracking and right-of-way predictions behave consistently.

The movement tracking and right-of-way logic are kept in separate files to make future adjustments easier without having to rewrite the main interface.
