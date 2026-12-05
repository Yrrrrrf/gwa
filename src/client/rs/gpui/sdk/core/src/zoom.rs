//! Zoom level in whole percent, so repeated steps never drift.

const MIN: u16 = 50;
const MAX: u16 = 200;
const STEP: u16 = 10;
const ACTUAL_SIZE: u16 = 100;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Zoom {
    percent: u16,
}

impl Default for Zoom {
    fn default() -> Self {
        Self {
            percent: ACTUAL_SIZE,
        }
    }
}

impl Zoom {
    pub fn factor(self) -> f32 {
        f32::from(self.percent) / f32::from(ACTUAL_SIZE)
    }

    pub fn zoom_in(&mut self) {
        self.percent = (self.percent + STEP).min(MAX);
    }

    pub fn zoom_out(&mut self) {
        self.percent = (self.percent - STEP).max(MIN);
    }

    pub fn reset(&mut self) {
        *self = Self::default();
    }
}

#[cfg(test)]
mod tests {
    use super::Zoom;

    #[test]
    fn zoom_stays_in_range_and_resets() {
        let mut zoom = Zoom::default();
        (0..30).for_each(|_| zoom.zoom_in());
        assert_eq!(zoom.factor(), 2.0);
        (0..30).for_each(|_| zoom.zoom_out());
        assert_eq!(zoom.factor(), 0.5);
        zoom.reset();
        assert_eq!(zoom, Zoom::default());
    }
}
