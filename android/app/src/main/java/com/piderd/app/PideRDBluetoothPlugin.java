package com.piderd.app;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.Closeable;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "PideRDBluetooth",
    permissions = @Permission(alias = "bluetooth", strings = { Manifest.permission.BLUETOOTH_CONNECT })
)
public class PideRDBluetoothPlugin extends Plugin {
    private static final UUID SERVICE_UUID = UUID.fromString("4e8a7bc5-5f5d-41cb-bd6d-0ee2a5d54a55");
    private static final int MAX_FRAME_BYTES = 16 * 1024;
    private static final int CONNECT_TIMEOUT_MS = 20000;
    private static final int IO_TIMEOUT_MS = 15000;
    private final Object lock = new Object();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();
    private Operation active;
    private boolean destroyed;

    private static final class Operation {
        PluginCall startCall;
        PluginCall sendCall;
        BluetoothServerSocket server;
        BluetoothSocket socket;
        ScheduledFuture<?> deadline;
        int phase;
        String receiptId;
        CountDownLatch receipt;
        boolean accepted;
        boolean answered;
        boolean finished;
    }

    private static final class TransferException extends IOException {
        final String code;

        TransferException(String message, String code) {
            super(message);
            this.code = code;
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        BluetoothAdapter adapter = adapter();
        boolean granted = hasPermission();
        JSObject result = new JSObject();
        result.put("supported", adapter != null);
        result.put("permissionGranted", granted);
        try {
            result.put("enabled", adapter != null && granted && adapter.isEnabled());
            call.resolve(result);
        } catch (SecurityException exception) {
            result.put("permissionGranted", false);
            result.put("enabled", false);
            call.resolve(result);
        }
    }

    @Override
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || hasPermission()) {
            permissionResult(call);
        } else {
            requestPermissionForAlias("bluetooth", call, "bluetoothPermissionResult");
        }
    }

    @PermissionCallback
    private void bluetoothPermissionResult(PluginCall call) {
        permissionResult(call);
    }

    private void permissionResult(PluginCall call) {
        JSObject result = new JSObject();
        result.put("bluetooth", hasPermission() ? "granted" : "denied");
        call.resolve(result);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS));
                call.resolve();
            } catch (Exception exception) {
                call.reject("No se pudieron abrir los ajustes de Bluetooth.", "SETTINGS_UNAVAILABLE");
            }
        });
    }

    @PluginMethod
    public void getPairedDevices(PluginCall call) {
        BluetoothAdapter adapter = requireAdapter(call);
        if (adapter == null) return;
        try {
            List<BluetoothDevice> paired = new ArrayList<>(adapter.getBondedDevices());
            paired.sort(Comparator.comparing(device -> deviceName(device).toLowerCase(java.util.Locale.ROOT)));
            JSArray devices = new JSArray();
            for (BluetoothDevice device : paired) {
                JSObject item = new JSObject();
                item.put("address", device.getAddress());
                item.put("name", deviceName(device));
                devices.put(item);
            }
            JSObject result = new JSObject();
            result.put("devices", devices);
            call.resolve(result);
        } catch (SecurityException exception) {
            call.reject("Permite el acceso a dispositivos cercanos para usar Bluetooth.", "PERMISSION_DENIED");
        }
    }

    @PluginMethod
    public void receive(PluginCall call) {
        BluetoothAdapter adapter = requireAdapter(call);
        if (adapter == null) return;
        int timeout = Math.max(10000, Math.min(120000, call.getInt("timeoutMs", 120000)));
        Operation operation = begin(call, false);
        if (operation == null) return;
        worker.execute(() -> receiveOrder(adapter, operation, timeout));
    }

    @PluginMethod
    public void send(PluginCall call) {
        BluetoothAdapter adapter = requireAdapter(call);
        if (adapter == null) return;
        String address = call.getString("address", "");
        JSObject payload = call.getObject("payload");
        if (!BluetoothAdapter.checkBluetoothAddress(address) || !validId(payload)) {
            call.reject("Selecciona un teléfono vinculado y un pedido válido.", "INVALID_ORDER");
            return;
        }
        try {
            BluetoothDevice device = adapter.getRemoteDevice(address);
            if (device.getBondState() != BluetoothDevice.BOND_BONDED) {
                call.reject("Primero vincula los dos teléfonos desde los ajustes de Bluetooth.", "NOT_PAIRED");
                return;
            }
            JSObject frame = new JSObject();
            frame.put("version", 1);
            frame.put("type", "order");
            frame.put("id", payload.getString("id"));
            frame.put("payload", payload);
            byte[] bytes = frame.toString().getBytes(StandardCharsets.UTF_8);
            if (bytes.length > MAX_FRAME_BYTES) {
                call.reject("El pedido es demasiado grande para compartirlo.", "ORDER_TOO_LARGE");
                return;
            }
            Operation operation = begin(call, true);
            if (operation == null) return;
            worker.execute(() -> sendOrder(device, bytes, payload.getString("id"), operation));
        } catch (SecurityException exception) {
            call.reject("Permite el acceso a dispositivos cercanos para usar Bluetooth.", "PERMISSION_DENIED");
        }
    }

    @PluginMethod
    public void confirmReceived(PluginCall call) {
        String id = call.getString("id", "");
        synchronized (lock) {
            if (active == null || active.receipt == null || !id.equals(active.receiptId) || active.answered) {
                call.reject("La recepción ya terminó. Vuelve a enviar el pedido si es necesario.", "RECEIPT_EXPIRED");
                return;
            }
            active.accepted = call.getBoolean("success", false);
            active.answered = true;
            active.receipt.countDown();
        }
        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        synchronized (lock) {
            if (active != null) {
                finish(active, false, "Operación cancelada.", "CANCELLED");
            } else {
                changed("idle", "Listo para compartir un pedido.");
            }
        }
        call.resolve();
    }

    private void sendOrder(BluetoothDevice device, byte[] bytes, String id, Operation operation) {
        try {
            BluetoothSocket socket = device.createRfcommSocketToServiceRecord(SERVICE_UUID);
            if (!attachSocket(operation, socket)) return;
            changedIfActive(operation, "connecting", "Conectando con el otro teléfono...");
            armTimeout(operation, CONNECT_TIMEOUT_MS, "No se pudo conectar. Abre Recibir en el otro teléfono y vuelve a intentar.");
            socket.connect();
            if (!isActive(operation)) return;
            changedIfActive(operation, "sending", "Enviando el pedido y esperando la confirmación...");
            armTimeout(operation, IO_TIMEOUT_MS, "No llegó la confirmación. Revisa el otro teléfono antes de volver a enviar.");
            writeFrame(socket, bytes);
            JSONObject ack = readFrame(socket);
            if (ack.optInt("version") != 1 || !"ack".equals(ack.optString("type")) || !id.equals(ack.optString("id"))) {
                throw new TransferException("La confirmación recibida no corresponde al pedido.", "INVALID_ACK");
            }
            if (!ack.optBoolean("success", false)) {
                throw new TransferException("El otro teléfono no pudo guardar el pedido. Puedes volver a intentarlo.", "NOT_SAVED");
            }
            finish(operation, true, "El otro teléfono confirmó que guardó el pedido.", null);
        } catch (Exception exception) {
            fail(operation, exception);
        }
    }

    private void receiveOrder(BluetoothAdapter adapter, Operation operation, int timeout) {
        try {
            BluetoothServerSocket server = adapter.listenUsingRfcommWithServiceRecord("PideRD Pedidos", SERVICE_UUID);
            synchronized (lock) {
                if (!isActive(operation)) {
                    close(server);
                    return;
                }
                operation.server = server;
                changed("listening", "Esperando un pedido. Mantén esta pantalla abierta.");
                JSObject started = new JSObject();
                started.put("listening", true);
                operation.startCall.resolve(started);
                operation.startCall = null;
            }
            armTimeout(operation, timeout, "Terminó el tiempo de espera. Pulsa Recibir para intentarlo de nuevo.");
            BluetoothSocket socket = server.accept(timeout);
            if (!attachSocket(operation, socket)) return;
            close(server);
            synchronized (lock) {
                if (operation.server == server) operation.server = null;
            }
            armTimeout(operation, IO_TIMEOUT_MS, "No se pudo completar la recepción. Vuelve a intentarlo.");
            BluetoothDevice device = socket.getRemoteDevice();
            if (device.getBondState() != BluetoothDevice.BOND_BONDED) {
                throw new TransferException("El teléfono emisor debe estar vinculado desde los ajustes de Bluetooth.", "NOT_PAIRED");
            }
            changedIfActive(operation, "receiving", "Recibiendo el pedido...");
            JSONObject frame = readFrame(socket);
            JSONObject payload = frame.optJSONObject("payload");
            if (frame.optInt("version") != 1 || !"order".equals(frame.optString("type")) || !validId(payload)
                || !payload.optString("id").equals(frame.optString("id"))) {
                throw new TransferException("El mensaje recibido no es un pedido compatible con PideRD.", "INVALID_ORDER");
            }
            armTimeout(operation, IO_TIMEOUT_MS, "No se confirmó el guardado del pedido. Solicita que lo envíen de nuevo.");
            String id = frame.getString("id");
            JSObject event = new JSObject();
            event.put("id", id);
            event.put("payload", payload);
            JSObject peer = new JSObject();
            peer.put("address", device.getAddress());
            peer.put("name", deviceName(device));
            event.put("device", peer);
            CountDownLatch receipt = new CountDownLatch(1);
            synchronized (lock) {
                if (!isActive(operation)) return;
                operation.receiptId = id;
                operation.receipt = receipt;
                notifyListeners("received", event);
            }
            boolean answered = receipt.await(10, TimeUnit.SECONDS);
            if (!isActive(operation)) return;
            boolean saved;
            synchronized (lock) {
                saved = answered && operation.accepted;
                operation.receipt = null;
            }
            JSObject ack = new JSObject();
            ack.put("version", 1);
            ack.put("type", "ack");
            ack.put("id", id);
            ack.put("success", saved);
            writeFrame(socket, ack.toString().getBytes(StandardCharsets.UTF_8));
            if (!saved) {
                throw new TransferException("No se confirmó el guardado del pedido. Solicita que lo envíen de nuevo.", "NOT_SAVED");
            }
            finish(operation, true, "Pedido recibido y guardado en este teléfono.", null);
        } catch (Exception exception) {
            fail(operation, exception);
        }
    }

    private Operation begin(PluginCall call, boolean sending) {
        synchronized (lock) {
            if (destroyed) {
                call.reject("La pantalla ya se cerró.", "CLOSED");
                return null;
            }
            if (active != null) {
                call.reject("Hay una operación de Bluetooth en curso. Espera o pulsa Cancelar.", "BUSY");
                return null;
            }
            Operation operation = new Operation();
            if (sending) operation.sendCall = call;
            else operation.startCall = call;
            active = operation;
            return operation;
        }
    }

    private boolean attachSocket(Operation operation, BluetoothSocket socket) {
        synchronized (lock) {
            if (!isActive(operation)) {
                close(socket);
                return false;
            }
            operation.socket = socket;
            return true;
        }
    }

    private void armTimeout(Operation operation, int timeout, String message) {
        synchronized (lock) {
            if (!isActive(operation)) return;
            if (operation.deadline != null) operation.deadline.cancel(false);
            int phase = ++operation.phase;
            operation.deadline = timer.schedule(() -> {
                synchronized (lock) {
                    if (isActive(operation) && operation.phase == phase) finish(operation, false, message, "TIMEOUT");
                }
            }, timeout, TimeUnit.MILLISECONDS);
        }
    }

    private void fail(Operation operation, Exception exception) {
        String message = "Se interrumpió la conexión. Comprueba Bluetooth y vuelve a intentarlo.";
        String code = "CONNECTION_FAILED";
        if (exception instanceof TransferException) {
            message = exception.getMessage();
            code = ((TransferException) exception).code;
        } else if (exception instanceof SecurityException) {
            message = "Permite el acceso a dispositivos cercanos para usar Bluetooth.";
            code = "PERMISSION_DENIED";
        } else if (exception instanceof JSONException || exception instanceof CharacterCodingException) {
            message = "El mensaje recibido no es un pedido compatible con PideRD.";
            code = "INVALID_MESSAGE";
        }
        finish(operation, false, message, code);
    }

    private void finish(Operation operation, boolean success, String message, String code) {
        synchronized (lock) {
            if (!isActive(operation)) return;
            operation.finished = true;
            active = null;
            if (operation.deadline != null) operation.deadline.cancel(false);
            if (operation.receipt != null) operation.receipt.countDown();
            close(operation.socket);
            close(operation.server);
            if (operation.sendCall != null) {
                if (success) {
                    JSObject result = new JSObject();
                    JSObject payload = operation.sendCall.getObject("payload");
                    result.put("id", payload == null ? "" : payload.getString("id"));
                    result.put("confirmed", true);
                    operation.sendCall.resolve(result);
                } else {
                    operation.sendCall.reject(message, code);
                }
            }
            if (operation.startCall != null) operation.startCall.reject(message, code);
            changed(success ? (operation.sendCall == null ? "received" : "sent") : ("CANCELLED".equals(code) ? "idle" : "error"), message);
        }
    }

    private JSONObject readFrame(BluetoothSocket socket) throws IOException, JSONException {
        DataInputStream input = new DataInputStream(socket.getInputStream());
        int length = input.readInt();
        if (length <= 0 || length > MAX_FRAME_BYTES) {
            throw new TransferException("El mensaje recibido tiene un tamaño no permitido.", "INVALID_SIZE");
        }
        byte[] bytes = new byte[length];
        input.readFully(bytes);
        String text = StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes)).toString();
        return new JSONObject(text);
    }

    private void writeFrame(BluetoothSocket socket, byte[] bytes) throws IOException {
        DataOutputStream output = new DataOutputStream(socket.getOutputStream());
        output.writeInt(bytes.length);
        output.write(bytes);
        output.flush();
    }

    private boolean validId(JSONObject payload) {
        if (payload == null || !(payload.opt("id") instanceof String)) return false;
        String id = payload.optString("id");
        return !id.trim().isEmpty() && id.length() <= 128;
    }

    private BluetoothAdapter adapter() {
        BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return manager == null ? null : manager.getAdapter();
    }

    private boolean hasPermission() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S || getPermissionState("bluetooth") == PermissionState.GRANTED;
    }

    private BluetoothAdapter requireAdapter(PluginCall call) {
        BluetoothAdapter adapter = adapter();
        if (adapter == null) {
            call.reject("Este dispositivo no admite Bluetooth.", "UNSUPPORTED");
            return null;
        }
        if (!hasPermission()) {
            call.reject("Permite el acceso a dispositivos cercanos para usar Bluetooth.", "PERMISSION_DENIED");
            return null;
        }
        try {
            if (!adapter.isEnabled()) {
                call.reject("Activa Bluetooth en los dos teléfonos desde los ajustes.", "BLUETOOTH_OFF");
                return null;
            }
        } catch (SecurityException exception) {
            call.reject("Permite el acceso a dispositivos cercanos para usar Bluetooth.", "PERMISSION_DENIED");
            return null;
        }
        return adapter;
    }

    private String deviceName(BluetoothDevice device) {
        String name = device.getName();
        return name == null || name.trim().isEmpty() ? "Dispositivo Bluetooth" : name;
    }

    private boolean isActive(Operation operation) {
        synchronized (lock) {
            return !destroyed && active == operation && !operation.finished;
        }
    }

    private void changedIfActive(Operation operation, String state, String message) {
        synchronized (lock) {
            if (isActive(operation)) changed(state, message);
        }
    }

    private void changed(String state, String message) {
        if (destroyed) return;
        JSObject event = new JSObject();
        event.put("state", state);
        event.put("message", message);
        notifyListeners("changed", event);
    }

    private static void close(Closeable socket) {
        if (socket == null) return;
        try {
            socket.close();
        } catch (IOException ignored) {
        }
    }

    @Override
    protected void handleOnStop() {
        synchronized (lock) {
            if (active != null) finish(active, false, "La operación terminó al salir de PideRD. Puedes intentarlo de nuevo.", "CANCELLED");
        }
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (lock) {
            if (active != null) finish(active, false, "La pantalla se cerró. Puedes intentarlo de nuevo.", "CLOSED");
            destroyed = true;
        }
        worker.shutdownNow();
        timer.shutdownNow();
    }
}
