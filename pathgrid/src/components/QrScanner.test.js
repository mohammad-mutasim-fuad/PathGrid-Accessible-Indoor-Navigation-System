/*
 * The "Scan a sign" window: live camera with a fake stream and decoder,
 * camera problems, and the photo fallback.
 */
import {
  act, render, screen, waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import QrScanner from './QrScanner';

const fakeStream = () => {
  const track = { stop: jest.fn() };
  return { track, stream: { getTracks: () => [track] } };
};

let originalMediaDevices;
beforeEach(() => {
  originalMediaDevices = navigator.mediaDevices;
  jest.useFakeTimers();
  // jsdom videos never load: report a playing video so frames get decoded.
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: () => 4 });
  HTMLMediaElement.prototype.play = jest.fn(() => Promise.resolve());
});
afterEach(() => {
  jest.useRealTimers();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originalMediaDevices });
  delete HTMLMediaElement.prototype.readyState;
});

const withCamera = (getUserMedia) => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });

test('a code seen by the camera is passed on; a rejected one is explained and scanning continues', async () => {
  const { stream, track } = fakeStream();
  withCamera(jest.fn().mockResolvedValue(stream));
  const decode = jest.fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce('https://evil.example/')
    .mockResolvedValue('https://site/?building=B&start=N1');
  const onResult = jest.fn((text) => (text.includes('evil') ? 'This QR code links to another website.' : null));
  const { unmount } = render(<QrScanner onResult={onResult} onClose={jest.fn()} createDecoder={async () => ({ decode })} />);

  expect(screen.getByRole('dialog', { name: 'Scan a PathGrid sign' })).toBeInTheDocument();
  expect(await screen.findByText(/Point the camera at the QR code/)).toBeInTheDocument();
  for (let i = 0; i < 4; i += 1) {
    // eslint-disable-next-line no-await-in-loop, testing-library/no-unnecessary-act
    await act(async () => { jest.advanceTimersByTime(300); });
  }
  expect(screen.getByRole('alert')).toHaveTextContent('This QR code links to another website.');
  expect(onResult).toHaveBeenLastCalledWith('https://site/?building=B&start=N1');
  const calls = decode.mock.calls.length;
  // eslint-disable-next-line testing-library/no-unnecessary-act
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(decode.mock.calls.length).toBe(calls); // stopped after a code was used
  unmount();
  expect(track.stop).toHaveBeenCalled();
});

test('a blocked camera explains how to allow it and offers a photo instead', async () => {
  withCamera(jest.fn().mockRejectedValue(Object.assign(new Error('no'), { name: 'NotAllowedError' })));
  render(<QrScanner onResult={jest.fn()} onClose={jest.fn()} createDecoder={async () => ({ decode: jest.fn() })} />);
  expect(await screen.findByText(/Camera access was blocked/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Use a photo instead' })).toBeEnabled();
});

test('no camera at all: the photo fallback reads the code from a picture', async () => {
  withCamera(undefined);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
  const onResult = jest.fn(() => null);
  const decodeFile = jest.fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce('https://site/?building=B&start=N1');
  jest.useRealTimers();
  render(<QrScanner onResult={onResult} onClose={jest.fn()} createDecoder={async () => ({ decode: jest.fn() })} decodeFile={decodeFile} />);
  expect(await screen.findByText(/No camera is available here/)).toBeInTheDocument();

  const photo = new File(['jpeg'], 'sign.jpg', { type: 'image/jpeg' });
  userEvent.upload(screen.getByLabelText('Photo of the sign'), photo);
  expect(await screen.findByRole('alert')).toHaveTextContent(/No QR code was found in that photo/);
  userEvent.upload(screen.getByLabelText('Photo of the sign'), new File(['jpeg2'], 'closer.jpg', { type: 'image/jpeg' }));
  await waitFor(() => expect(onResult).toHaveBeenCalledWith('https://site/?building=B&start=N1'));
});

test('Escape and the close button close the scanner', async () => {
  withCamera(undefined);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
  const onClose = jest.fn();
  jest.useRealTimers();
  render(<QrScanner onResult={jest.fn()} onClose={onClose} createDecoder={async () => ({ decode: jest.fn() })} />);
  await screen.findByText(/No camera is available here/);
  userEvent.keyboard('{Escape}');
  userEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledTimes(2);
});
