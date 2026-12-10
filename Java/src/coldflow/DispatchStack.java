package coldflow;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/**
 * Custom Stack implementation (DSA CO3) for tracking dispatched batch history.
 * Does NOT use java.util.Stack. Implements a singly-linked LIFO stack.
 * Supports "Undo Last Dispatch" to restore the batch back to Supabase and FEFO inventory.
 */
public class DispatchStack {

    public static class DispatchedRecord {
        private final Batch batch;
        private final LocalDateTime dispatchTimestamp;

        public DispatchedRecord(Batch batch) {
            this.batch = batch;
            this.dispatchTimestamp = LocalDateTime.now();
        }

        public Batch getBatch() { return batch; }
        public LocalDateTime getDispatchTimestamp() { return dispatchTimestamp; }
    }

    private static class Node {
        final DispatchedRecord data;
        Node next;

        Node(DispatchedRecord data, Node next) {
            this.data = data;
            this.next = next;
        }
    }

    private Node topNode;
    private int size;

    public DispatchStack() {
        this.topNode = null;
        this.size = 0;
    }

    public synchronized void push(Batch batch) {
        if (batch == null) return;
        this.topNode = new Node(new DispatchedRecord(batch), topNode);
        this.size++;
    }

    public synchronized DispatchedRecord pop() {
        if (isEmpty()) return null;
        DispatchedRecord rec = topNode.data;
        topNode = topNode.next;
        size--;
        return rec;
    }

    public synchronized DispatchedRecord peek() {
        if (isEmpty()) return null;
        return topNode.data;
    }

    public synchronized boolean isEmpty() {
        return topNode == null;
    }

    public synchronized int size() {
        return size;
    }

    public synchronized List<DispatchedRecord> getHistory() {
        List<DispatchedRecord> list = new ArrayList<>();
        Node curr = topNode;
        while (curr != null) {
            list.add(curr.data);
            curr = curr.next;
        }
        return list;
    }

    public synchronized void clear() {
        topNode = null;
        size = 0;
    }
}
