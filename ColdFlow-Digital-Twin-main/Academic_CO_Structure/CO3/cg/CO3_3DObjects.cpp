// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Computer Graphics (CG) | Course Outcome: CO3
// File    : CO3_3DObjects.cpp
// Purpose : Hierarchical 3D warehouse objects (zones, multi-tier racks, cartons)
// =============================================================================

#if defined(__APPLE__)
#define GL_SILENCE_DEPRECATION
#include <OpenGL/gl.h>
#include <OpenGL/glu.h>
#include <GLUT/glut.h>
#else
#include <GL/freeglut.h>
#include <GL/gl.h>
#include <GL/glu.h>
#endif
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>

static int selectedZone = 1;
static float cameraAngle = 20.0f;
static float temperature[6] = {-18.0f, -16.5f, 3.5f, 4.0f, 22.0f, 21.0f};
static float targetTemp[6]  = {-18.0f, -18.0f, 4.0f, 4.0f, 22.0f, 22.0f};

static void statusColor(int z) {
    float diff = std::fabs(temperature[z - 1] - targetTemp[z - 1]);
    if (diff <= 1.5f) glColor3f(0.18f, 0.78f, 0.36f);
    else if (diff <= 3.0f) glColor3f(1.0f, 0.66f, 0.12f);
    else glColor3f(0.92f, 0.20f, 0.18f);
}

static void solidBox(float x, float y, float z, float sx, float sy, float sz) {
    glPushMatrix();
    glTranslatef(x, y, z);
    glScalef(sx, sy, sz);
    glutSolidCube(1.0);
    glPopMatrix();
}

static void wireBox(float x, float y, float z, float sx, float sy, float sz) {
    glPushMatrix();
    glTranslatef(x, y, z);
    glScalef(sx, sy, sz);
    glutWireCube(1.0);
    glPopMatrix();
}

static void drawRack(float x, float z) {
    glColor3f(0.58f, 0.68f, 0.78f);
    solidBox(x - 0.42f, 0.75f, z, 0.07f, 1.5f, 0.07f);
    solidBox(x + 0.42f, 0.75f, z, 0.07f, 1.5f, 0.07f);
    for (int level = 0; level < 3; ++level) {
        solidBox(x, 0.25f + level * 0.48f, z, 0.9f, 0.06f, 0.52f);
    }
    for (int level = 0; level < 3; ++level) {
        float y = 0.39f + level * 0.48f;
        for (int c = 0; c < 2; ++c) {
            glColor3f(0.85f + 0.05f * c, 0.55f + 0.08f * level, 0.22f);
            solidBox(x - 0.20f + c * 0.40f, y, z, 0.30f, 0.22f, 0.30f);
        }
    }
}

static void drawZone(float x, float z, int zoneId) {
    glPushMatrix();
    glTranslatef(x, 0.0f, z);
    if (zoneId == selectedZone) glScalef(1.08f, 1.0f, 1.08f);

    statusColor(zoneId);
    solidBox(0.0f, -0.08f, 0.0f, 2.35f, 0.16f, 2.05f);

    glColor3f(zoneId == selectedZone ? 1.0f : 0.72f,
              zoneId == selectedZone ? 0.92f : 0.80f,
              zoneId == selectedZone ? 0.25f : 0.90f);
    wireBox(0.0f, 0.85f, 0.0f, 2.35f, 1.75f, 2.05f);

    drawRack(-0.55f, -0.30f);
    drawRack(0.55f, -0.30f);

    statusColor(zoneId);
    solidBox(0.0f, 1.80f, 0.90f, 0.72f, 0.18f, 0.12f);
    glPopMatrix();
}

static void display() {
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
    int w = glutGet(GLUT_WINDOW_WIDTH), h = std::max(1, glutGet(GLUT_WINDOW_HEIGHT));

    glMatrixMode(GL_PROJECTION);
    glLoadIdentity();
    gluPerspective(45.0, (double)w / h, 1.0, 100.0);

    glMatrixMode(GL_MODELVIEW);
    glLoadIdentity();
    glTranslatef(0.0f, -0.4f, -13.5f);
    glRotatef(18.0f, 1.0f, 0.0f, 0.0f);
    glRotatef(cameraAngle, 0.0f, 1.0f, 0.0f);

    drawZone(-2.6f, -2.2f, 1);
    drawZone( 0.0f, -2.2f, 2);
    drawZone( 2.6f, -2.2f, 3);
    drawZone(-2.6f,  0.2f, 4);
    drawZone( 0.0f,  0.2f, 5);
    drawZone( 2.6f,  0.2f, 6);

    glColor3f(0.40f, 0.50f, 0.62f);
    solidBox(0.0f, 2.05f, -1.0f, 8.1f, 0.12f, 5.2f);

    glutSwapBuffers();
}

static void keyboard(unsigned char key, int, int) {
    if (key >= '1' && key <= '6') selectedZone = key - '0';
    else if (key == 'q' || key == 'Q') cameraAngle -= 5.0f;
    else if (key == 'e' || key == 'E') cameraAngle += 5.0f;
    else if (key == 27) std::exit(0);
    glutPostRedisplay();
}

int main(int argc, char** argv) {
    glutInit(&argc, argv);
    glutInitDisplayMode(GLUT_DOUBLE | GLUT_RGB | GLUT_DEPTH);
    glutInitWindowSize(1024, 680);
    glutCreateWindow("ColdFlow CG CO3 - Hierarchical 3D Warehouse Objects");
    glClearColor(0.035f, 0.055f, 0.085f, 1.0f);
    glEnable(GL_DEPTH_TEST);
    glutDisplayFunc(display);
    glutKeyboardFunc(keyboard);
    glutMainLoop();
    return 0;
}
